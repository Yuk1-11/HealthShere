import Foundation
import FirebaseAuth
import Combine

/// アプリ全体の状態。HealthKit / Watch から受け取った心拍を Firestore に送る。
@MainActor
final class MonitorStore: ObservableObject {
    static let shared = MonitorStore()

    let auth = AuthManager()
    let family = FamilyStore()
    private let health = HealthKitManager()
    private let uploader = HeartRateUploader()
    private let phoneSession = PhoneSessionManager()

    @Published private(set) var latestBPM: Int?
    @Published private(set) var latestDate: Date?
    @Published private(set) var latestSource: String?
    @Published private(set) var lastUploadDate: Date?
    @Published private(set) var uploadedCount = 0
    @Published private(set) var isWatchLive = false
    @Published var errorMessage: String?

    /// ユーザーが「自動送信」をオフにしたら送らない
    @Published var isSharingEnabled: Bool {
        didSet {
            UserDefaults.standard.set(isSharingEnabled, forKey: Self.sharingKey)
            restartObserving()
        }
    }

    @Published private(set) var healthAuthorizationRequested: Bool {
        didSet { UserDefaults.standard.set(healthAuthorizationRequested, forKey: Self.healthAuthKey) }
    }

    private static let sharingKey = "sharingEnabled"
    private static let healthAuthKey = "healthAuthorizationRequested"
    private var started = false
    private var liveTimeout: Task<Void, Never>?
    private var familyForwarding: AnyCancellable?

    private init() {
        let defaults = UserDefaults.standard
        isSharingEnabled = defaults.object(forKey: Self.sharingKey) as? Bool ?? true
        healthAuthorizationRequested = defaults.bool(forKey: Self.healthAuthKey)
    }

    var status: HeartRateStatus? { latestBPM.map(HeartRateStatus.init(bpm:)) }

    /// 起動時に一度だけ呼ぶ
    func startIfPossible() {
        guard !started, FirebaseBootstrap.isConfigured else { return }
        started = true

        auth.onChange = { [weak self] user in
            guard let self else { return }
            self.phoneSession.updateSignInState(signedIn: user != nil, userName: self.auth.displayName)
            if let user {
                self.family.start(userId: user.uid, userName: self.auth.displayName)
                Task { await RetentionCleaner.purgeIfNeeded(userId: user.uid) }
            } else {
                self.family.stop()
            }
            self.restartObserving()
        }
        auth.start()

        phoneSession.onLiveHeartRate = { [weak self] live in self?.handleLive(live) }
        phoneSession.activate()

        // 見守っている家族の最新心拍を Apple Watch に転送する
        familyForwarding = family.$watching
            .map { people in
                people.map {
                    FamilyMemberSnapshot(id: $0.id, name: $0.name, bpm: $0.latest?.bpm, date: $0.latest?.date)
                }
            }
            .removeDuplicates()
            .debounce(for: .seconds(1), scheduler: RunLoop.main)
            .sink { [weak self] members in self?.phoneSession.updateFamily(members) }

        restartObserving()
    }

    func requestHealthAuthorization() async {
        guard HealthKitManager.isAvailable else {
            errorMessage = "この端末ではヘルスケアを利用できません"
            return
        }
        do {
            try await health.requestAuthorization()
            healthAuthorizationRequested = true
            restartObserving()
            syncNow()
        } catch {
            errorMessage = "ヘルスケアへのアクセスを許可できませんでした: \(error.localizedDescription)"
        }
    }

    /// 前回以降の HealthKit サンプルを今すぐ送る
    func syncNow() {
        guard let uid = auth.user?.uid, isSharingEnabled, healthAuthorizationRequested else { return }
        health.fetchNewSamples(userId: uid) { [weak self] readings in
            Task { @MainActor in self?.handleReadings(readings, userId: uid) }
        }
    }

    /// アプリが前面に来たとき
    func appDidBecomeActive() {
        syncNow()
        Task { await AlertNotifier.shared.refreshStatus() }
        if let uid = auth.user?.uid {
            Task { await RetentionCleaner.purgeIfNeeded(userId: uid) }
        }
    }

    /// BGAppRefreshTask から呼ばれる
    func performBackgroundRefresh() async {
        guard FirebaseBootstrap.isConfigured else { return }
        startIfPossible()
        // バックグラウンド起動直後は認証リスナーより先に currentUser が使える
        guard let uid = auth.user?.uid ?? Auth.auth().currentUser?.uid else { return }
        syncNow()
        await family.checkOnce(userId: uid)
        await RetentionCleaner.purgeIfNeeded(userId: uid)
    }

    func signOut() {
        if let uid = auth.user?.uid { health.resetAnchor(userId: uid) }
        health.stopObserving()
        family.stop()
        auth.signOut()
        latestBPM = nil
        latestDate = nil
        uploadedCount = 0
    }

    // MARK: - 内部処理

    private func restartObserving() {
        guard let uid = auth.user?.uid, isSharingEnabled, healthAuthorizationRequested,
              HealthKitManager.isAvailable else {
            health.stopObserving()
            return
        }
        health.startObserving(userId: uid) { [weak self] readings in
            Task { @MainActor in
                guard let self else { return }
                self.handleReadings(readings, userId: uid)
                // ヘルスケアの更新でアプリが起きたついでに、見守っている人も確認する
                await self.family.checkIfDue(userId: uid)
            }
        }
    }

    private func handleReadings(_ readings: [HealthKitManager.Reading], userId: String) {
        guard !readings.isEmpty else { return }
        if let newest = readings.max(by: { $0.date < $1.date }), newest.date > (latestDate ?? .distantPast) {
            latestBPM = newest.bpm
            latestDate = newest.date
            latestSource = "ヘルスケア"
        }
        uploader.upload(readings, userId: userId) { [weak self] written, error in
            Task { @MainActor in self?.didUpload(count: written, error: error) }
        }
    }

    private func handleLive(_ live: LiveHeartRate) {
        latestBPM = live.bpm
        latestDate = live.timestamp
        latestSource = "Apple Watch（ライブ）"
        isWatchLive = true
        liveTimeout?.cancel()
        liveTimeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            guard !Task.isCancelled else { return }
            self?.isWatchLive = false
        }

        guard let uid = auth.user?.uid, isSharingEnabled else { return }
        uploader.uploadLive(live, userId: uid) { [weak self] error in
            Task { @MainActor in self?.didUpload(count: 1, error: error) }
        }
    }

    private func didUpload(count: Int, error: Error?) {
        if let error {
            errorMessage = "送信に失敗しました: \(error.localizedDescription)"
        } else {
            uploadedCount += count
            lastUploadDate = Date()
            errorMessage = nil
        }
    }
}
