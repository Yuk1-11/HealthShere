import Foundation
import FirebaseAuth

@MainActor
final class AuthManager: ObservableObject {
    @Published private(set) var user: User?
    @Published private(set) var isReady = false

    private var handle: AuthStateDidChangeListenerHandle?
    var onChange: ((User?) -> Void)?

    func start() {
        guard FirebaseBootstrap.isConfigured, handle == nil else { return }
        user = Auth.auth().currentUser
        handle = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in
                guard let self else { return }
                self.user = user
                self.isReady = true
                self.onChange?(user)
            }
        }
    }

    var displayName: String {
        user?.displayName ?? user?.email ?? ""
    }

    /// Web 版と同じく、メール認証済みのアカウントだけログインできる
    func signIn(email: String, password: String) async throws {
        let result = try await Auth.auth().signIn(withEmail: email, password: password)
        try await result.user.reload()
        guard result.user.isEmailVerified else {
            try? await result.user.sendEmailVerification()
            try? Auth.auth().signOut()
            throw AuthError.emailNotVerified
        }
    }

    func signOut() {
        try? Auth.auth().signOut()
    }

    /// パスワード再設定メールを送る。Web 版と同じく、登録の有無を外から推測されないよう
    /// 「該当なし」などのエラーは成功と同じ扱いにし、通信・回数制限のエラーだけを伝える。
    func sendPasswordReset(email: String) async throws {
        do {
            try await Auth.auth().sendPasswordReset(withEmail: email)
        } catch {
            let nsError = error as NSError
            guard nsError.domain == AuthErrorDomain else { throw error }
            switch AuthErrorCode(rawValue: nsError.code) {
            case .tooManyRequests, .networkError:
                throw error
            default:
                return
            }
        }
    }

    enum AuthError: LocalizedError {
        case emailNotVerified

        var errorDescription: String? {
            switch self {
            case .emailNotVerified:
                return "メールアドレスが未確認です。確認メールを再送信したので、リンクを開いてからログインしてください。"
            }
        }
    }

    static func message(for error: Error) -> String {
        if let local = error as? LocalizedError, let desc = local.errorDescription {
            return desc
        }
        let nsError = error as NSError
        guard nsError.domain == AuthErrorDomain else { return error.localizedDescription }
        switch AuthErrorCode(rawValue: nsError.code) {
        case .wrongPassword, .invalidCredential, .userNotFound, .invalidEmail:
            return "メールアドレスまたはパスワードが正しくありません"
        case .tooManyRequests:
            return "試行が多すぎます。しばらく待ってからお試しください"
        case .networkError:
            return "ネットワークに接続できません"
        default:
            return error.localizedDescription
        }
    }
}
