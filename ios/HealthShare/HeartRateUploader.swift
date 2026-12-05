import Foundation
import FirebaseFirestore

/// Firestore の heartRateBuckets コレクションへ書き込む。
///
/// Firestore の無料枠（書き込み 2万回/日）に収めるため、心拍は 1 時間ごとに
/// 1 ドキュメント（heartRateBuckets/{uid}_{yyyyMMddHH}）にまとめ、
/// readings 配列に arrayUnion で追記する。同じ計測は同じ値になるので二重登録されない。
/// 形式は Web 側の web/src/heart-rate.js と同じ。
final class HeartRateUploader {
    enum Source: String {
        case healthkit
        case appleWatchLive = "apple_watch_live"
    }

    struct Reading {
        let bpm: Int
        let date: Date
        let source: Source
    }

    static let collection = "heartRateBuckets"
    static let retentionDays = 90

    /// ライブ心拍の書き込み間隔。正常値は 60 秒、異常値・状態の変化は 10 秒に 1 回まで
    var liveNormalInterval: TimeInterval = 60
    var liveAbnormalInterval: TimeInterval = 10
    private var lastLiveUpload: Date = .distantPast
    private var lastLiveStatus: HeartRateStatus = .normal

    private var db: Firestore { Firestore.firestore() }

    private static let hourFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyyMMddHH"
        return f
    }()

    static func bucketId(userId: String, date: Date) -> String {
        "\(userId)_\(hourFormatter.string(from: date))"
    }

    static func hourStart(of date: Date) -> Date {
        Date(timeIntervalSince1970: (date.timeIntervalSince1970 / 3600).rounded(.down) * 3600)
    }

    /// 読み取りを 1 時間ごとにまとめて書き込む（バケット 1 つにつき書き込み 1 回）
    func upload(_ readings: [Reading], userId: String, completion: @escaping (Error?) -> Void) {
        let valid = readings.filter { (20...250).contains($0.bpm) }
        guard !valid.isEmpty else { return completion(nil) }

        let grouped = Dictionary(grouping: valid) { Self.bucketId(userId: userId, date: $0.date) }
        let batch = db.batch()
        for (id, items) in grouped {
            let entries: [[String: Any]] = items.map { r in
                ["t": Int64((r.date.timeIntervalSince1970 * 1000).rounded()), "bpm": r.bpm, "src": r.source.rawValue]
            }
            batch.setData([
                "userId": userId,
                "hourStart": Timestamp(date: Self.hourStart(of: items[0].date)),
                "readings": FieldValue.arrayUnion(entries),
                "updatedAt": FieldValue.serverTimestamp()
            ], forDocument: db.collection(Self.collection).document(id), merge: true)
        }
        batch.commit { error in
            if let error, Self.isPermissionDenied(error) {
                completion(UploadError.permissionDenied)
            } else {
                completion(error)
            }
        }
    }

    /// 間引いた結果、書き込んだ場合は true
    @discardableResult
    func uploadLive(_ live: LiveHeartRate, userId: String, completion: @escaping (Error?) -> Void) -> Bool {
        let status = live.status
        let elapsed = live.timestamp.timeIntervalSince(lastLiveUpload)
        let urgent = status.isAbnormal || status != lastLiveStatus
        guard elapsed >= (urgent ? liveAbnormalInterval : liveNormalInterval) else { return false }
        lastLiveUpload = live.timestamp
        lastLiveStatus = status
        upload([Reading(bpm: live.bpm, date: live.timestamp, source: .appleWatchLive)],
               userId: userId, completion: completion)
        return true
    }

    /// 保存期間を過ぎた自分のバケットを削除する（容量の無料枠 1GiB を超えないように）
    func deleteOldBuckets(userId: String) {
        let cutoff = Date().addingTimeInterval(-Double(Self.retentionDays) * 24 * 3600)
        db.collection(Self.collection)
            .whereField("userId", isEqualTo: userId)
            .whereField("hourStart", isLessThan: Timestamp(date: cutoff))
            .order(by: "hourStart", descending: true)
            .limit(to: 400)
            .getDocuments { [weak self] snapshot, error in
                guard let self, let docs = snapshot?.documents, !docs.isEmpty, error == nil else { return }
                let batch = self.db.batch()
                docs.forEach { batch.deleteDocument($0.reference) }
                batch.commit()
            }
    }

    enum UploadError: LocalizedError {
        case permissionDenied
        var errorDescription: String? {
            "Firestore への書き込みが拒否されました。firestore.rules がデプロイされているか確認してください。"
        }
    }

    private static func isPermissionDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == FirestoreErrorDomain && ns.code == FirestoreErrorCode.permissionDenied.rawValue
    }
}
