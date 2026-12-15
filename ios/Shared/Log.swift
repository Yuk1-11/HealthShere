import os

/// アプリのログ。`print` と違い、埋め込んだ値（ID・エラー内容など）は既定で伏せ字になり、
/// 端末のログから個人情報が読み取られないようにする（開発中の Xcode では見える）。
enum Log {
    private static let subsystem = "com.WithU.HealthShere"
    static let app = Logger(subsystem: subsystem, category: "app")
    static let sync = Logger(subsystem: subsystem, category: "sync")
    static let family = Logger(subsystem: subsystem, category: "family")
    static let health = Logger(subsystem: subsystem, category: "health")
}
