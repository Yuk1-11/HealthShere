import Foundation
import FirebaseFirestore

/// Firestore の heartRates コレクションへ書き込む。
/// ドキュメント ID に HealthKit サンプルの UUID を使うので、同じサンプルが二重登録されない
/// （ルールで update を禁止しているため、既存 ID への再送は拒否されるだけで害はない）。
final class HeartRateUploader {
    enum Source: String {
        case healthkit
        case appleWatchLive = "apple_watch_live"
    }

    /// ライブ心拍は数秒おきに届くので、正常値はこの間隔に間引いて書き込む
    var liveMinInterval: TimeInterval = 15
    private var lastLiveUpload: Date = .distantPast
    private var lastLiveStatus: HeartRateStatus = .normal

    private var db: Firestore { Firestore.firestore() }

    func upload(_ readings: [HealthKitManager.Reading], userId: String,
                completion: @escaping (Error?) -> Void) {
        let valid = readings.filter { (20...250).contains($0.bpm) }
        guard !valid.isEmpty else { return completion(nil) }

        let group = DispatchGroup()
        let lock = NSLock()
        var otherError: Error?
        var deniedCount = 0

        for reading in valid {
            group.enter()
            write(id: reading.id, bpm: reading.bpm, date: reading.date, source: .healthkit, userId: userId) { error in
                lock.lock()
                if let error {
                    if Self.isPermissionDenied(error) { deniedCount += 1 } else if otherError == nil { otherError = error }
                }
                lock.unlock()
                group.leave()
            }
        }
        group.notify(queue: .main) {
            // 一部だけ拒否 = 送信済みサンプルの再送（update 禁止ルール）なので問題なし。
            // 全部拒否された場合はルールの未デプロイなど設定ミスの可能性が高い。
            if otherError == nil, deniedCount == valid.count, valid.count > 1 {
                completion(UploadError.permissionDenied)
            } else {
                completion(otherError)
            }
        }
    }

    enum UploadError: LocalizedError {
        case permissionDenied
        var errorDescription: String? {
            "Firestore への書き込みが拒否されました。firestore.rules がデプロイされているか確認してください。"
        }
    }

    /// 書き込んだ場合 true（間引いた場合 false）
    @discardableResult
    func uploadLive(_ live: LiveHeartRate, userId: String, completion: @escaping (Error?) -> Void) -> Bool {
        let status = live.status
        let due = live.timestamp.timeIntervalSince(lastLiveUpload) >= liveMinInterval
        guard due || status.isAbnormal || status != lastLiveStatus else { return false }
        lastLiveUpload = live.timestamp
        lastLiveStatus = status
        write(id: "live-\(live.id)", bpm: live.bpm, date: live.timestamp,
              source: .appleWatchLive, userId: userId, completion: completion)
        return true
    }

    private func write(id: String, bpm: Int, date: Date, source: Source, userId: String,
                       completion: @escaping (Error?) -> Void) {
        let data: [String: Any] = [
            "userId": userId,
            "heartRate": bpm,
            "timestamp": Timestamp(date: date),
            "source": source.rawValue,
            "status": HeartRateStatus(bpm: bpm).rawValue,
            "createdAt": FieldValue.serverTimestamp()
        ]
        db.collection("heartRates").document(id).setData(data, completion: completion)
    }

    private static func isPermissionDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == FirestoreErrorDomain && ns.code == FirestoreErrorCode.permissionDenied.rawValue
    }
}
