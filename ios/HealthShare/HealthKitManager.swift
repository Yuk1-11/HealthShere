import Foundation
import HealthKit

/// HealthKit から心拍数を読み取る。
///
/// Apple Watch は普段から数分おきに心拍を計測しており、それが iPhone の
/// ヘルスケアに同期される。ここでは HKObserverQuery + HKAnchoredObjectQuery で
/// 「前回以降に増えたサンプル」だけを取り出し、バックグラウンドでも受け取れるようにする。
final class HealthKitManager {
    struct Reading {
        let id: String
        let bpm: Int
        let date: Date
        /// ヘルスケアが記録した運動状態（"sedentary" / "active"）。記録がなければ nil
        var motion: String? = nil
    }

    static var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    private let store = HKHealthStore()
    private let heartRateType = HKQuantityType(.heartRate)
    private let bpmUnit = HKUnit.count().unitDivided(by: .minute())
    private var observer: HKObserverQuery?
    private let queue = DispatchQueue(label: "healthshare.healthkit")
    private var isFetching = false

    /// 初回同期やアンカー紛失時に遡る期間
    private let backfillInterval: TimeInterval = 24 * 60 * 60

    /// ライブ送信（Watch アプリのワークアウト）由来のサンプルは別経路で送るので除外する
    private var excludedBundlePrefix: String {
        (Bundle.main.bundleIdentifier ?? "") + ".watchkitapp"
    }

    func requestAuthorization() async throws {
        try await store.requestAuthorization(toShare: [], read: [heartRateType])
    }

    /// 新しいサンプルが届くたびに handler を呼ぶ。handler の中でアップロードを開始すること。
    func startObserving(userId: String, handler: @escaping ([Reading]) -> Void) {
        stopObserving()

        let query = HKObserverQuery(sampleType: heartRateType, predicate: nil) { [weak self] _, completion, error in
            guard let self, error == nil else {
                completion()
                return
            }
            self.fetchNewSamples(userId: userId) { readings in
                if !readings.isEmpty { handler(readings) }
                completion()
            }
        }
        observer = query
        store.execute(query)
        store.enableBackgroundDelivery(for: heartRateType, frequency: .immediate) { _, error in
            if let error { Log.health.error("バックグラウンド配信の有効化に失敗: \(String(describing: error))") }
        }
    }

    func stopObserving() {
        if let observer { store.stop(observer) }
        observer = nil
        store.disableBackgroundDelivery(for: heartRateType) { _, _ in }
    }

    /// 前回のアンカー以降のサンプルを取得する
    func fetchNewSamples(userId: String, completion: @escaping ([Reading]) -> Void) {
        queue.async { [self] in
            guard !isFetching else {
                completion([])
                return
            }
            isFetching = true

            let predicate = HKQuery.predicateForSamples(
                withStart: Date().addingTimeInterval(-backfillInterval), end: nil
            )
            let query = HKAnchoredObjectQuery(
                type: heartRateType,
                predicate: predicate,
                anchor: loadAnchor(userId: userId),
                limit: HKObjectQueryNoLimit
            ) { [weak self] _, samples, _, newAnchor, error in
                guard let self else { return }
                self.queue.async {
                    defer { self.isFetching = false }
                    if let error {
                        Log.health.error("HealthKit 取得エラー: \(String(describing: error))")
                        completion([])
                        return
                    }
                    let readings = (samples as? [HKQuantitySample] ?? [])
                        .filter { !$0.sourceRevision.source.bundleIdentifier.hasPrefix(self.excludedBundlePrefix) }
                        .map { sample in
                            Reading(
                                id: sample.uuid.uuidString,
                                bpm: Int(sample.quantity.doubleValue(for: self.bpmUnit).rounded()),
                                date: sample.endDate,
                                motion: Self.motionContext(sample)
                            )
                        }
                    // Firestore は送信をローカルにキューするので、ここでアンカーを進めてよい
                    if let newAnchor { self.saveAnchor(newAnchor, userId: userId) }
                    completion(readings)
                }
            }
            store.execute(query)
        }
    }

    private static func motionContext(_ sample: HKQuantitySample) -> String? {
        guard let raw = sample.metadata?[HKMetadataKeyHeartRateMotionContext] as? NSNumber,
              let context = HKHeartRateMotionContext(rawValue: raw.intValue) else { return nil }
        switch context {
        case .sedentary: return "sedentary"
        case .active: return "active"
        default: return nil
        }
    }

    func resetAnchor(userId: String) {
        UserDefaults.standard.removeObject(forKey: anchorKey(userId))
    }

    // MARK: - アンカーの保存（ユーザーごと）

    private func anchorKey(_ userId: String) -> String { "hk.heartRate.anchor.\(userId)" }

    private func loadAnchor(userId: String) -> HKQueryAnchor? {
        guard let data = UserDefaults.standard.data(forKey: anchorKey(userId)) else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
    }

    private func saveAnchor(_ anchor: HKQueryAnchor, userId: String) {
        if let data = try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: true) {
            UserDefaults.standard.set(data, forKey: anchorKey(userId))
        }
    }
}
