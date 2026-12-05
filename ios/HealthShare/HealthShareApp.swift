import SwiftUI
import FirebaseCore

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        FirebaseBootstrap.configure()
        // HealthKit のバックグラウンド配信は起動直後に observer を登録しておく必要がある
        MonitorStore.shared.startIfPossible()
        return true
    }
}

@main
struct HealthShareApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(MonitorStore.shared)
                .environmentObject(MonitorStore.shared.auth)
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active {
                MonitorStore.shared.syncNow()
            }
        }
    }
}

enum FirebaseBootstrap {
    /// GoogleService-Info.plist が無い場合に起動時クラッシュさせないためのフラグ
    private(set) static var isConfigured = false

    static func configure() {
        guard !isConfigured else { return }
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
            print("⚠️ GoogleService-Info.plist が見つかりません。ios/README.md を参照してください。")
            return
        }
        FirebaseApp.configure()
        isConfigured = true
    }
}
