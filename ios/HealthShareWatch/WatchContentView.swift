import SwiftUI

struct WatchContentView: View {
    @EnvironmentObject private var workout: WorkoutManager
    @EnvironmentObject private var connection: WatchSessionManager

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Image(systemName: "heart.fill").foregroundStyle(.red)
                    Text(workout.heartRate.map(String.init) ?? "--")
                        .font(.system(size: 44, weight: .bold, design: .rounded))
                        .monospacedDigit()
                    Text("bpm").font(.footnote).foregroundStyle(.secondary)
                }

                if let status = workout.status {
                    Text(status.label)
                        .font(.headline)
                        .foregroundStyle(status.color)
                }

                Button {
                    Task {
                        if workout.isRunning { workout.stop() } else { await workout.start() }
                    }
                } label: {
                    Label(workout.isRunning ? "停止" : "ライブ計測",
                          systemImage: workout.isRunning ? "stop.fill" : "play.fill")
                }
                .tint(workout.isRunning ? .red : .green)

                Text(phoneStatus)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)

                if let error = workout.errorMessage {
                    Text(error).font(.footnote).foregroundStyle(.red)
                }

                if workout.isRunning {
                    Text("計測中はバッテリーを多く消費します")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal)
        }
    }

    private var phoneStatus: String {
        if !connection.phoneSignedIn {
            return "iPhone の HealthShare でログインしてください"
        }
        let link = connection.isReachable ? "iPhone と接続中" : "iPhone に後で送信"
        return connection.phoneUserName.isEmpty ? link : "\(connection.phoneUserName) · \(link)"
    }
}
