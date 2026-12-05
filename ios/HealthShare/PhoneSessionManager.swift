import Foundation
import WatchConnectivity

/// Apple Watch アプリからのライブ心拍を受け取り、ログイン状態を Watch に伝える
final class PhoneSessionManager: NSObject, WCSessionDelegate {
    var onLiveHeartRate: ((LiveHeartRate) -> Void)?
    private var pendingContext: [String: Any]?

    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    func updateSignInState(signedIn: Bool, userName: String) {
        let context: [String: Any] = [
            WatchKeys.phoneSignedIn: signedIn,
            WatchKeys.phoneUserName: userName
        ]
        guard WCSession.isSupported(), WCSession.default.activationState == .activated else {
            pendingContext = context
            return
        }
        try? WCSession.default.updateApplicationContext(context)
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        if state == .activated, let context = pendingContext {
            try? session.updateApplicationContext(context)
            pendingContext = nil
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        // 別の Apple Watch に切り替えたときは再アクティベートする
        session.activate()
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        handle(message)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                 replyHandler: @escaping ([String: Any]) -> Void) {
        handle(message)
        replyHandler(["ok": true])
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        handle(userInfo)
    }

    private func handle(_ message: [String: Any]) {
        guard let live = LiveHeartRate(message: message) else { return }
        DispatchQueue.main.async { self.onLiveHeartRate?(live) }
    }
}
