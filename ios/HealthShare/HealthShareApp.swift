import SwiftUI
import FirebaseCore

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        FirebaseBootstrap.configure()
        AlertNotifier.shared.activate()
        // バックグラウンド更新の登録は起動処理の中で行う必要がある
        BackgroundRefresh.register()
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
                .environmentObject(MonitorStore.shared.family)
                .environmentObject(AlertNotifier.shared)
        }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .active:
                MonitorStore.shared.appDidBecomeActive()
            case .background:
                BackgroundRefresh.schedule()
            default:
                break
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
            Log.app.fault("GoogleService-Info.plist が見つかりません。ios/README.md を参照してください。")
            return
        }
        FirebaseApp.configure()
        isConfigured = true
    }
}
