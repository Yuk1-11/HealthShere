import Foundation

/// Apple Watch → iPhone に WatchConnectivity で送る 1 件の心拍。
/// WCSession の辞書はプロパティリスト型しか使えないため手で変換する。
struct LiveHeartRate: Equatable {
    let id: String
    let bpm: Int
    let timestamp: Date

    init(id: String = UUID().uuidString, bpm: Int, timestamp: Date) {
        self.id = id
        self.bpm = bpm
        self.timestamp = timestamp
    }

    var status: HeartRateStatus { HeartRateStatus(bpm: bpm) }

    var message: [String: Any] {
        [
            WatchKeys.type: WatchKeys.heartRateType,
            "id": id,
            "bpm": bpm,
            "timestamp": timestamp.timeIntervalSince1970
        ]
    }

    init?(message: [String: Any]) {
        guard message[WatchKeys.type] as? String == WatchKeys.heartRateType,
              let id = message["id"] as? String,
              let bpm = message["bpm"] as? Int,
              let ts = message["timestamp"] as? TimeInterval else { return nil }
        self.init(id: id, bpm: bpm, timestamp: Date(timeIntervalSince1970: ts))
    }
}

enum WatchKeys {
    static let type = "type"
    static let heartRateType = "heartRate"
    /// iPhone → Watch の applicationContext: iPhone でログイン済みか
    static let phoneSignedIn = "phoneSignedIn"
    static let phoneUserName = "phoneUserName"
    /// iPhone → Watch の applicationContext: 見守っている家族の最新心拍（[[String: Any]]）
    static let family = "family"
    static let familyUpdatedAt = "familyUpdatedAt"
}
