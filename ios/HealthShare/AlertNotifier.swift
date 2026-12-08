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

    /// これより古い読み取りでは通知しない（起動直後に昔の異常値で鳴らさないため）。
    /// バックグラウンド更新は 15 分以上の間隔になるので、少し長めにしている。
    static let freshness: TimeInterval = 30 * 60

    @Published private(set) var isAuthorized = false
    @Published private(set) var canAsk = true

    private let center = UNUserNotificationCenter.current()
    private let lastNotifiedKey = "alert.lastNotifiedReading"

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

    /// 新しい異常値なら通知する。同じ読み取りでは 1 回だけ。
    func notifyIfNeeded(ownerId: String, name: String, readingId: String, bpm: Int, date: Date) {
        let status = HeartRateStatus(bpm: bpm)
        guard status.isAbnormal,
              Date().timeIntervalSince(date) <= Self.freshness else { return }

        var notified = UserDefaults.standard.dictionary(forKey: lastNotifiedKey) as? [String: String] ?? [:]
        guard notified[ownerId] != readingId else { return }
        notified[ownerId] = readingId
        UserDefaults.standard.set(notified, forKey: lastNotifiedKey)

        let content = UNMutableNotificationContent()
        content.title = "HealthShare \(status.label)"
        content.body = "\(name)さんの心拍数が \(bpm) bpm です（\(date.formatted(date: .omitted, time: .shortened))）"
        content.sound = .default
        content.threadIdentifier = ownerId

        // 同じ人の通知は最新の 1 件に置き換える
        let request = UNNotificationRequest(identifier: "alert-\(ownerId)", content: content, trigger: nil)
        center.add(request)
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
