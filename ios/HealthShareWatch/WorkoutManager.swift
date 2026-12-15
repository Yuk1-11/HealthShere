import Foundation
import HealthKit

/// ワークアウトセッションを使って心拍を連続計測する（数秒おきに更新される）。
/// ワークアウトとしては保存せず破棄するので、フィットネスの記録には残らない。
@MainActor
final class WorkoutManager: NSObject, ObservableObject {
    @Published private(set) var heartRate: Int?
    @Published private(set) var lastUpdate: Date?
    @Published private(set) var isRunning = false
    @Published var errorMessage: String?

    private let store = HKHealthStore()
    private let heartRateType = HKQuantityType(.heartRate)
    private let bpmUnit = HKUnit.count().unitDivided(by: .minute())
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?

    /// iPhone へ送る最短間隔（異常値はすぐ送る）
    private let sendInterval: TimeInterval = 5
    private var lastSent: Date = .distantPast

    var status: HeartRateStatus? { heartRate.map(HeartRateStatus.init(bpm:)) }

    func requestAuthorization() async -> Bool {
        guard HKHealthStore.isHealthDataAvailable() else { return false }
        do {
            try await store.requestAuthorization(toShare: [HKObjectType.workoutType()],
                                                 read: [heartRateType])
            return true
        } catch {
            errorMessage = "ヘルスケアの許可に失敗しました"
            return false
        }
    }

    func start() async {
        guard !isRunning, await requestAuthorization() else { return }

        let config = HKWorkoutConfiguration()
        config.activityType = .other
        config.locationType = .indoor

        do {
            let session = try HKWorkoutSession(healthStore: store, configuration: config)
            let builder = session.associatedWorkoutBuilder()
            builder.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
            session.delegate = self
            builder.delegate = self
            self.session = session
            self.builder = builder

            let start = Date()
            session.startActivity(with: start)
            try await builder.beginCollection(at: start)
            isRunning = true
            errorMessage = nil
        } catch {
            errorMessage = "計測を開始できませんでした: \(error.localizedDescription)"
            self.session = nil
            self.builder = nil
        }
    }

    func stop() {
        session?.end()
    }

    private func finish() async {
        guard let builder else { return }
        do {
            try await builder.endCollection(at: Date())
        } catch {
            Log.health.error("endCollection エラー: \(String(describing: error))")
        }
        builder.discardWorkout()
        self.builder = nil
        self.session = nil
        isRunning = false
    }

    private func receive(bpm: Int, at date: Date) {
        heartRate = bpm
        lastUpdate = date
        let live = LiveHeartRate(bpm: bpm, timestamp: date)
        if live.status.isAbnormal || date.timeIntervalSince(lastSent) >= sendInterval {
            lastSent = date
            WatchSessionManager.shared.send(live)
        }
    }
}

extension WorkoutManager: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession,
                                    didChangeTo toState: HKWorkoutSessionState,
                                    from fromState: HKWorkoutSessionState,
                                    date: Date) {
        guard toState == .ended else { return }
        Task { @MainActor in await self.finish() }
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        Task { @MainActor in
            self.errorMessage = "計測が中断されました: \(error.localizedDescription)"
            await self.finish()
        }
    }
}

extension WorkoutManager: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder,
                                    didCollectDataOf collectedTypes: Set<HKSampleType>) {
        let type = HKQuantityType(.heartRate)
        guard collectedTypes.contains(type),
              let stats = workoutBuilder.statistics(for: type),
              let quantity = stats.mostRecentQuantity() else { return }
        let bpm = Int(quantity.doubleValue(for: HKUnit.count().unitDivided(by: .minute())).rounded())
        let date = stats.mostRecentQuantityDateInterval()?.end ?? Date()
        Task { @MainActor in self.receive(bpm: bpm, at: date) }
    }
}
