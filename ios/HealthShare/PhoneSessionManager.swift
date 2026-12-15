import Foundation
import WatchConnectivity

/// Apple Watch アプリからのライブ心拍を受け取り、ログイン状態を Watch に伝える
final class PhoneSessionManager: NSObject, WCSessionDelegate {
    var onLiveHeartRate: ((LiveHeartRate) -> Void)?
    /// applicationContext は丸ごと置き換わるので、送る内容をまとめて持っておく
    private var context: [String: Any] = [:]
    private var lastFamily: [FamilyMemberSnapshot]?

    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    func updateSignInState(signedIn: Bool, userName: String) {
        context[WatchKeys.phoneSignedIn] = signedIn
        context[WatchKeys.phoneUserName] = userName
        if !signedIn {
            context[WatchKeys.family] = []
            lastFamily = []
        }
        pushContext()
    }

    /// 見守っている家族の最新心拍を Apple Watch に伝える（変化があったときだけ）
    func updateFamily(_ members: [FamilyMemberSnapshot]) {
        guard members != lastFamily else { return }
        lastFamily = members
        context[WatchKeys.family] = FamilyMemberSnapshot.encode(members)
        context[WatchKeys.familyUpdatedAt] = Date().timeIntervalSince1970
        pushContext()
    }

    private func pushContext() {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated,
              !context.isEmpty else { return }
        // ペアリングされた Watch にアプリが無いときは送らない
        guard WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { return }
        do {
            try WCSession.default.updateApplicationContext(context)
        } catch {
            Log.sync.error("applicationContext の送信に失敗: \(String(describing: error))")
        }
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        guard state == .activated else { return }
        DispatchQueue.main.async { self.pushContext() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionWatchStateDidChange(_ session: WCSession) {
        // Watch アプリがインストールされたら最新の状態を送り直す
        DispatchQueue.main.async { self.pushContext() }
    }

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
