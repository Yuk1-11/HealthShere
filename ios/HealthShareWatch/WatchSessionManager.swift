import Foundation
import WatchConnectivity

/// iPhone への送信と、iPhone のログイン状態の受信
final class WatchSessionManager: NSObject, ObservableObject, WCSessionDelegate {
    static let shared = WatchSessionManager()

    @Published private(set) var phoneSignedIn = false
    @Published private(set) var phoneUserName = ""
    @Published private(set) var isReachable = false
    /// iPhone から届いた、見守っている家族の最新心拍
    @Published private(set) var family: [FamilyMemberSnapshot] = []
    @Published private(set) var familyUpdatedAt: Date?

    /// iPhone に届かないときに transferUserInfo で溜める間隔（正常値のみ間引く）
    private let queuedInterval: TimeInterval = 60
    private var lastQueued: Date = .distantPast

    private override init() {
        super.init()
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func send(_ live: LiveHeartRate) {
        let session = WCSession.default
        guard session.activationState == .activated else { return }

        if session.isReachable {
            session.sendMessage(live.message, replyHandler: nil) { [weak self] _ in
                self?.enqueue(live)
            }
        } else {
            enqueue(live)
        }
    }

    /// iPhone がスリープ中などでも、後でまとめて届くように保存する
    private func enqueue(_ live: LiveHeartRate) {
        guard live.status.isAbnormal || live.timestamp.timeIntervalSince(lastQueued) >= queuedInterval else { return }
        lastQueued = live.timestamp
        WCSession.default.transferUserInfo(live.message)
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        apply(session.receivedApplicationContext)
        updateReachability(session)
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        updateReachability(session)
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        apply(applicationContext)
    }

    private func updateReachability(_ session: WCSession) {
        let reachable = session.isReachable
        DispatchQueue.main.async { self.isReachable = reachable }
    }

    private func apply(_ context: [String: Any]) {
        guard let signedIn = context[WatchKeys.phoneSignedIn] as? Bool else { return }
        let name = context[WatchKeys.phoneUserName] as? String ?? ""
        let family = signedIn ? FamilyMemberSnapshot.decode(context[WatchKeys.family]) : []
        let updatedAt = (context[WatchKeys.familyUpdatedAt] as? TimeInterval)
            .map(Date.init(timeIntervalSince1970:))
        DispatchQueue.main.async {
            self.phoneSignedIn = signedIn
            self.phoneUserName = name
            self.family = family
            self.familyUpdatedAt = updatedAt
        }
    }
}
