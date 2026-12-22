import Foundation
import UserNotifications

/// 見守っている人の心拍が「注意」「危険」になったときにローカル通知を出す。
///
/// FCM（プッシュ通知）は Cloud Functions が必要で無料プランでは使えないため、
/// アプリ自身が Firestore を監視して通知する方式にしている。
/// 届くのは「アプリが動いている間」と「iOS がバックグラウンド更新を許したとき」。
@MainActor
final class AlertNotifier: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = AlertNotifier()

    @Published private(set) var isAuthorized = false
    @Published private(set) var canAsk = true

    private let center = UNUserNotificationCenter.current()
    private let stateKey = "alert.state.v2"

    private override init() {
        super.init()
    }

    /// AppDelegate から起動時に呼ぶ（アプリ表示中も通知バナーを出すため）
    func activate() {
        center.delegate = self
        Task { await refreshStatus() }
    }

    func refreshStatus() async {
        let settings = await center.notificationSettings()
        isAuthorized = settings.authorizationStatus == .authorized
            || settings.authorizationStatus == .provisional
        canAsk = settings.authorizationStatus == .notDetermined
    }

    func requestAuthorization() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        await refreshStatus()
    }

    /// 見守っている人の直近の記録を判定し、必要なら通知する（HeartRateAlertPolicy）。
    ///
    /// - 危険はすぐ、注意は 10 分以上か 3 回以上続いたときだけ通知
    /// - 悪化したらすぐ、同じ状態が続くときは 30 分おきに再通知
    /// - 正常に戻ったら、そのことも知らせる
    /// - 危険の通知は「即時通知（Time Sensitive）」を指定する。ただし有料の Apple Developer Program の
    ///   権限（project.yml）がないビルドでは通常の通知として扱われ、集中モード中は届かないことがある
    func evaluate(ownerId: String, name: String, readings: [HeartRateAlertPolicy.Reading], now: Date = Date()) {
        let assessment = HeartRateAlertPolicy.assess(readings, now: now)
        var states = loadStates()
        let decision = HeartRateAlertPolicy.decide(assessment, state: states[ownerId], now: now)
        if let state = decision.state { states[ownerId] = state }
        saveStates(states)
        guard let kind = decision.kind else { return }

        let message = HeartRateAlertPolicy.message(kind, assessment, who: name)
        let content = UNMutableNotificationContent()
        content.title = message.title
        content.body = message.body
        content.threadIdentifier = ownerId
        switch (kind, assessment.level) {
        case (.recovered, _):
            content.interruptionLevel = .passive
        case (_, .danger):
            content.sound = .default
            content.interruptionLevel = .timeSensitive
        default:
            content.sound = .default
            content.interruptionLevel = .active
        }

        // 同じ人の通知は最新の 1 件に置き換える
        let request = UNNotificationRequest(identifier: "alert-\(ownerId)", content: content, trigger: nil)
        center.add(request) { error in
            if let error { Log.family.error("通知の登録に失敗: \(error.localizedDescription)") }
        }
    }

    private func loadStates() -> [String: HeartRateAlertPolicy.NotificationState] {
        guard let data = UserDefaults.standard.data(forKey: stateKey) else { return [:] }
        return (try? JSONDecoder().decode([String: HeartRateAlertPolicy.NotificationState].self, from: data)) ?? [:]
    }

    private func saveStates(_ states: [String: HeartRateAlertPolicy.NotificationState]) {
        if let data = try? JSONEncoder().encode(states) { UserDefaults.standard.set(data, forKey: stateKey) }
    }

    /// 共有が外れた人の状態を消す
    func forget(ownerId: String) {
        var states = loadStates()
        states[ownerId] = nil
        saveStates(states)
    }

    // MARK: - UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }
}
