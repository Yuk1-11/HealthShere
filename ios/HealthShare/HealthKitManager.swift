import Foundation
import HealthKit

/// HealthKit から心拍数を読み取る。
///
/// Apple Watch は普段から数分おきに心拍を計測しており、それが iPhone の
/// ヘルスケアに同期される。ここでは HKObserverQuery + HKAnchoredObjectQuery で
/// 「前回以降に増えたサンプル」だけを取り出し、バックグラウンドでも受け取れるようにする。
///
/// 書き込み回数を減らすため、取り出したサンプルを送らない（まとめて後で送る）と判断した場合は
/// アンカーを進めない。次回の取得で同じサンプルがもう一度含まれる。
final class HealthKitManager {
    typealias Reading = HeartRateUploader.Reading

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

    /// 新しいサンプルが届くたびに shouldSend で送るか判断し、送るなら handler を呼ぶ。
    func startObserving(userId: String,
                        shouldSend: @escaping ([Reading]) -> Bool,
                        handler: @escaping ([Reading]) -> Void) {
        stopObserving()

        let query = HKObserverQuery(sampleType: heartRateType, predicate: nil) { [weak self] _, completion, error in
            guard let self, error == nil else {
                completion()
                return
            }
            self.fetchNewSamples(userId: userId, shouldSend: shouldSend) { readings in
                if !readings.isEmpty { handler(readings) }
                completion()
            }
        }
        observer = query
        store.execute(query)
        store.enableBackgroundDelivery(for: heartRateType, frequency: .immediate) { _, error in
            if let error { print("バックグラウンド配信の有効化に失敗:", error) }
        }
    }

    func stopObserving() {
        if let observer { store.stop(observer) }
        observer = nil
        store.disableBackgroundDelivery(for: heartRateType) { _, _ in }
    }

    /// 前回のアンカー以降のサンプルを取得する。shouldSend が false ならアンカーを進めず空を返す
    func fetchNewSamples(userId: String,
                         shouldSend: @escaping ([Reading]) -> Bool = { _ in true },
                         completion: @escaping ([Reading]) -> Void) {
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
                        print("HealthKit 取得エラー:", error)
                        completion([])
                        return
                    }
                    let readings = (samples as? [HKQuantitySample] ?? [])
                        .filter { !$0.sourceRevision.source.bundleIdentifier.hasPrefix(self.excludedBundlePrefix) }
                        .map { sample in
                            Reading(
                                bpm: Int(sample.quantity.doubleValue(for: self.bpmUnit).rounded()),
                                date: sample.endDate,
                                source: .healthkit
                            )
                        }
                    let send = !readings.isEmpty && shouldSend(readings)
                    // Firestore は送信をローカルにキューするので、送ると決めた時点でアンカーを進めてよい
                    if let newAnchor, send || readings.isEmpty {
                        self.saveAnchor(newAnchor, userId: userId)
                    }
                    completion(send ? readings : [])
                }
            }
            store.execute(query)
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
