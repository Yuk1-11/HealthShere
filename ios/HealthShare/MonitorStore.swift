import Foundation
import FirebaseAuth

/// アプリ全体の状態。HealthKit / Watch から受け取った心拍を Firestore に送る。
@MainActor
final class MonitorStore: ObservableObject {
    static let shared = MonitorStore()

    let auth = AuthManager()
    private let health = HealthKitManager()
    private let uploader = HeartRateUploader()
    private let phoneSession = PhoneSessionManager()
    private let sendPolicy = BatchSendPolicy()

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
            self.restartObserving()
            self.cleanupIfNeeded()
        }
        auth.start()

        phoneSession.onLiveHeartRate = { [weak self] live in self?.handleLive(live) }
        phoneSession.activate()

        restartObserving()
        cleanupIfNeeded()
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

    /// 前回以降の HealthKit サンプルを今すぐ送る（5分のまとめ待ちをしない）
    func syncNow() {
        guard let uid = auth.user?.uid, isSharingEnabled, healthAuthorizationRequested else { return }
        let policy = sendPolicy
        health.fetchNewSamples(userId: uid, shouldSend: { _ in policy.markSent(); return true }) { [weak self] readings in
            Task { @MainActor in self?.handleReadings(readings, userId: uid) }
        }
    }

    func signOut() {
        if let uid = auth.user?.uid { health.resetAnchor(userId: uid) }
        health.stopObserving()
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
        let policy = sendPolicy
        health.startObserving(userId: uid, shouldSend: { policy.shouldSend($0) }) { [weak self] readings in
            Task { @MainActor in self?.handleReadings(readings, userId: uid) }
        }
    }

    private func handleReadings(_ readings: [HealthKitManager.Reading], userId: String) {
        guard !readings.isEmpty else { return }
        if let newest = readings.max(by: { $0.date < $1.date }), newest.date > (latestDate ?? .distantPast) {
            latestBPM = newest.bpm
            latestDate = newest.date
            latestSource = "ヘルスケア"
        }
        uploader.upload(readings, userId: userId) { [weak self] error in
            Task { @MainActor in self?.didUpload(count: readings.count, error: error) }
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

    /// 1日1回、保存期間を過ぎたデータを削除する
    private func cleanupIfNeeded() {
        guard let uid = auth.user?.uid else { return }
        let key = "lastCleanup.\(uid)"
        let last = UserDefaults.standard.object(forKey: key) as? Date ?? .distantPast
        guard Date().timeIntervalSince(last) > 24 * 3600 else { return }
        UserDefaults.standard.set(Date(), forKey: key)
        uploader.deleteOldBuckets(userId: uid)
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

/// HealthKit のサンプルを送るタイミングを決める。
/// 正常値だけなら前回の送信から 5 分たつまで待ち（まとめて 1 回で書き込む）、
/// 異常値が含まれていればすぐに送る。HealthKit のキューから呼ばれるのでロックで守る。
final class BatchSendPolicy: @unchecked Sendable {
    var interval: TimeInterval = 5 * 60
    private var lastSent: Date = .distantPast
    private let lock = NSLock()

    func shouldSend(_ readings: [HealthKitManager.Reading]) -> Bool {
        lock.lock(); defer { lock.unlock() }
        let abnormal = readings.contains { HeartRateStatus(bpm: $0.bpm).isAbnormal }
        guard abnormal || Date().timeIntervalSince(lastSent) >= interval else { return false }
        lastSent = Date()
        return true
    }

    func markSent() {
        lock.lock(); lastSent = Date(); lock.unlock()
    }
}
