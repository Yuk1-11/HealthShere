import Foundation

/// iPhone → Apple Watch に applicationContext で送る「見守っている家族」の最新心拍。
/// WCSession の辞書はプロパティリスト型しか使えないため手で変換する。
struct FamilyMemberSnapshot: Identifiable, Equatable {
    let id: String
    let name: String
    let bpm: Int?
    let date: Date?

    var status: HeartRateStatus? { bpm.map(HeartRateStatus.init(bpm:)) }

    /// 30 分以上データが届いていない（iPhone・Web と同じ基準）
    func isStale(now: Date = Date()) -> Bool {
        guard let date else { return true }
        return now.timeIntervalSince(date) > 30 * 60
    }

    init(id: String, name: String, bpm: Int?, date: Date?) {
        self.id = id
        self.name = name
        self.bpm = bpm
        self.date = date
    }

    var dictionary: [String: Any] {
        var dict: [String: Any] = ["id": id, "name": name]
        if let bpm { dict["bpm"] = bpm }
        if let date { dict["timestamp"] = date.timeIntervalSince1970 }
        return dict
    }

    init?(dictionary: [String: Any]) {
        guard let id = dictionary["id"] as? String,
              let name = dictionary["name"] as? String else { return nil }
        self.id = id
        self.name = name
        self.bpm = dictionary["bpm"] as? Int
        self.date = (dictionary["timestamp"] as? TimeInterval).map(Date.init(timeIntervalSince1970:))
    }

    static func encode(_ members: [FamilyMemberSnapshot]) -> [[String: Any]] {
        members.map(\.dictionary)
    }

    static func decode(_ value: Any?) -> [FamilyMemberSnapshot] {
        guard let list = value as? [[String: Any]] else { return [] }
        return list.compactMap(FamilyMemberSnapshot.init(dictionary:))
    }
}
