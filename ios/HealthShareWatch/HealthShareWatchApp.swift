import SwiftUI

@main
struct HealthShareWatchApp: App {
    @StateObject private var workout = WorkoutManager()
    @StateObject private var connection = WatchSessionManager.shared

    var body: some Scene {
        WindowGroup {
            WatchContentView()
                .environmentObject(workout)
                .environmentObject(connection)
        }
    }
}
