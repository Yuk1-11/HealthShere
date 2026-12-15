import Foundation
import FirebaseFirestore

/// Firestore の heartRates コレクションへ書き込む。
///
/// 大量書き込み対策（HeartRateSampling）:
/// - ドキュメント ID は「ユーザー ID_分の通し番号」。ルールで強制しているので、1 人 1 分に 1 件まで
/// - 正常な値は 5 分に 1 件、異常な値は 1 分ごとに一番異常な値を送る
/// 同じ分を二度送っても、ルールが上書きを禁止しているので拒否されるだけで害はない（二重登録もしない）。
final class HeartRateUploader {
    enum Source: String {
        case healthkit
        case appleWatchLive = "apple_watch_live"
    }

    /// 間引きの基準（最後に送ったヘルスケアの心拍）
    private var lastHealthKit: HeartRateSampling.Sample?
    /// ライブ計測で、この分はもう送ったか
    private var lastLiveMinute: Int64?

    private var db: Firestore { Firestore.firestore() }

    /// 送った件数を返す
    func upload(_ readings: [HealthKitManager.Reading], userId: String,
                completion: @escaping (Int, Error?) -> Void) {
        let samples = readings.map { HeartRateSampling.Sample(bpm: $0.bpm, date: $0.date, motion: $0.motion) }
        let selected = HeartRateSampling.select(samples, after: lastHealthKit)
        guard !selected.isEmpty else { return completion(0, nil) }
        lastHealthKit = selected.last

        let group = DispatchGroup()
        let lock = NSLock()
        var otherError: Error?
        var written = 0

        for sample in selected {
            group.enter()
            write(sample, source: .healthkit, userId: userId) { error in
                lock.lock()
                if let error {
                    // 拒否 = 同じ分をもう送ってある（再送）。それ以外は通信などの問題
                    if !Self.isPermissionDenied(error), otherError == nil { otherError = error }
                } else {
                    written += 1
                }
                lock.unlock()
                group.leave()
            }
        }
        group.notify(queue: .main) { completion(written, otherError) }
    }

    /// ライブ計測の心拍を送る。送った場合 true（間引いた場合 false）
    @discardableResult
    func uploadLive(_ live: LiveHeartRate, userId: String, completion: @escaping (Error?) -> Void) -> Bool {
        let sample = HeartRateSampling.Sample(bpm: live.bpm, date: live.timestamp)
        let minute = HeartRateSampling.minuteIndex(live.timestamp)
        // 1 分に 1 件まで（ルールで同じ分は 1 件しか書けない）。ライブ計測なので正常でも 1 分おきに送る。
        // 同じ分の中で後から異常になった場合は、次の分の値として最長 1 分遅れで届く。
        guard minute != lastLiveMinute else { return false }
        lastLiveMinute = minute
        write(sample, source: .appleWatchLive, userId: userId, completion: completion)
        return true
    }

    private func write(_ sample: HeartRateSampling.Sample, source: Source, userId: String,
                       completion: @escaping (Error?) -> Void) {
        var data: [String: Any] = [
            "userId": userId,
            "heartRate": sample.bpm,
            "timestamp": Timestamp(date: sample.date),
            "source": source.rawValue,
            "status": HeartRateStatus(bpm: sample.bpm).rawValue,
            "createdAt": FieldValue.serverTimestamp()
        ]
        if let motion = sample.motion { data["motionContext"] = motion }
        let id = HeartRateSampling.documentId(userId: userId, date: sample.date)
        db.collection("heartRates").document(id).setData(data, completion: completion)
    }

    private static func isPermissionDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == FirestoreErrorDomain && ns.code == FirestoreErrorCode.permissionDenied.rawValue
    }
}
