import Foundation

/// 異常心拍の判定と通知の判断。
///
/// Web の web/src/alert-policy.js と同じ規則で、両方とも
/// tests/fixtures/alert-policy-cases.json の同じケースでテストしている（tests/swift/main.swift）。
/// 規則を変えたら、両方のコードとケースを一緒に更新すること。
///
/// - 危険: 直近の値が危険ならすぐ知らせる（見逃すより誤報のほうがよい）
/// - 注意: 異常が 10 分以上、または 3 回以上続いたときだけ知らせる（一瞬の跳ねでは鳴らさない）
/// - 計測エラーとみられる値（25 未満・230 超）は使わない
/// - 正常な値に挟まれた 1 回だけの危険値は誤計測とみなす。2 回以上続いた危険は、今が正常でも知らせる
/// - ヘルスケアが「運動中」と記録した高い心拍は、注意としては知らせない（危険は知らせる）
enum HeartRateAlertPolicy {
    static let plausibleRange = 25...230
    static let window: TimeInterval = 30 * 60
    static let futureTolerance: TimeInterval = 5 * 60
    static let sustainDuration: TimeInterval = 10 * 60
    static let sustainCount = 3
    static let repeatInterval: TimeInterval = 30 * 60

    struct Reading: Equatable {
        let id: String
        let bpm: Int
        let date: Date
        /// ヘルスケアの運動状態（"sedentary" / "active"）。不明なら nil
        var motion: String? = nil
    }

    enum Level: String, Codable, Comparable {
        case unknown, normal, warning, danger
        var rank: Int {
            switch self {
            case .unknown: return -1
            case .normal: return 0
            case .warning: return 1
            case .danger: return 2
            }
        }
        static func < (a: Level, b: Level) -> Bool { a.rank < b.rank }
    }

    enum Direction: String { case low, high }

    struct Assessment: Equatable {
        var level: Level
        var ongoing: Bool
        var direction: Direction? = nil
        var bpm: Int? = nil
        var date: Date? = nil
        var readingId: String? = nil
        var minutes: Int? = nil
        var suppressed: String? = nil
    }

    private struct Classified {
        let reading: Reading
        let level: Level
        let direction: Direction?
    }

    private static func classify(_ r: Reading) -> Classified {
        let t = (criticalLow: HeartRateThresholds.criticalLow, low: HeartRateThresholds.low,
                 high: HeartRateThresholds.high, criticalHigh: HeartRateThresholds.criticalHigh)
        if r.bpm <= t.criticalLow { return Classified(reading: r, level: .danger, direction: .low) }
        if r.bpm >= t.criticalHigh { return Classified(reading: r, level: .danger, direction: .high) }
        if r.bpm <= t.low { return Classified(reading: r, level: .warning, direction: .low) }
        if r.bpm >= t.high { return Classified(reading: r, level: .warning, direction: .high) }
        return Classified(reading: r, level: .normal, direction: nil)
    }

    /// 正常範囲から一番遠い記録（同じなら新しいほう）
    private static func mostSevere(_ run: [Classified]) -> Classified {
        func distance(_ c: Classified) -> Int {
            let bpm = c.reading.bpm
            if bpm <= HeartRateThresholds.low { return HeartRateThresholds.low - bpm }
            if bpm >= HeartRateThresholds.high { return bpm - HeartRateThresholds.high }
            return 0
        }
        return run.reduce(run[0]) { distance($1) >= distance($0) ? $1 : $0 }
    }

    private static func minutes(from a: Date, to b: Date) -> Int {
        Int((b.timeIntervalSince(a) / 60).rounded())
    }

    /// 直近の記録から、知らせるべき状態かを判断する（readings は順不同でよい）
    static func assess(_ readings: [Reading], now: Date = Date()) -> Assessment {
        let recent = readings
            .filter { plausibleRange.contains($0.bpm) }
            .filter { $0.date >= now.addingTimeInterval(-window) && $0.date <= now.addingTimeInterval(futureTolerance) }
            .sorted { $0.date < $1.date }
            .map(classify)

        guard let latest = recent.last else { return Assessment(level: .unknown, ongoing: false) }

        // 1. 今も続いている異常
        if latest.level != .normal {
            var run: [Classified] = []
            for c in recent.reversed() {
                if c.level == .normal || c.direction != latest.direction { break }
                run.insert(c, at: 0)
            }
            let pick = mostSevere(run)
            var base = Assessment(level: .warning, ongoing: true, direction: latest.direction,
                                  bpm: pick.reading.bpm, date: latest.reading.date,
                                  readingId: latest.reading.id,
                                  minutes: minutes(from: run[0].reading.date, to: latest.reading.date))
            if run.contains(where: { $0.level == .danger }) {
                base.level = .danger
                return base
            }
            let sustained = latest.reading.date.timeIntervalSince(run[0].reading.date) >= sustainDuration
                || run.count >= sustainCount
            if sustained {
                if latest.direction == .high, run.allSatisfy({ $0.reading.motion == "active" }) {
                    return Assessment(level: .normal, ongoing: true, readingId: latest.reading.id, suppressed: "active")
                }
                return base
            }
        }

        // 2. もう収まったが、2 回以上続いた危険
        if recent.count >= 2 {
            for i in stride(from: recent.count - 1, through: 1, by: -1) {
                let a = recent[i - 1], b = recent[i]
                guard a.level == .danger, b.level == .danger, a.direction == b.direction else { continue }
                var start = i - 1
                while start > 0, recent[start - 1].level == .danger, recent[start - 1].direction == b.direction {
                    start -= 1
                }
                let run = Array(recent[start...i])
                return Assessment(level: .danger, ongoing: false, direction: b.direction,
                                  bpm: mostSevere(run).reading.bpm, date: b.reading.date,
                                  readingId: b.reading.id,
                                  minutes: minutes(from: run[0].reading.date, to: b.reading.date))
            }
        }

        return Assessment(level: .normal, ongoing: latest.level == .normal, readingId: latest.reading.id)
    }

    // MARK: - 通知するか

    struct NotificationState: Codable, Equatable {
        var level: Level
        var readingId: String?
        var notifiedAt: Date
    }

    enum NotificationKind: String { case alert, reminder, recovered }

    struct Decision: Equatable {
        var kind: NotificationKind?
        var state: NotificationState?
        var notify: Bool { kind != nil }
    }

    static func decide(_ a: Assessment, state s: NotificationState?, now: Date = Date()) -> Decision {
        let lastRank = s?.level.rank ?? 0

        if a.level == .warning || a.level == .danger {
            if let s, a.readingId == s.readingId { return Decision(kind: nil, state: s) }
            let next = NotificationState(level: a.ongoing ? a.level : .normal, readingId: a.readingId, notifiedAt: now)
            if a.level.rank > lastRank { return Decision(kind: .alert, state: next) }
            if a.ongoing, let s, lastRank >= 1, now.timeIntervalSince(s.notifiedAt) >= repeatInterval {
                return Decision(kind: .reminder, state: next)
            }
            return Decision(kind: nil, state: s)
        }

        if a.level == .normal, var s, lastRank >= 1 {
            s.level = .normal
            return Decision(kind: .recovered, state: s)
        }
        return Decision(kind: nil, state: s)
    }

    /// 通知の文言
    static func message(_ kind: NotificationKind, _ a: Assessment, who: String) -> (title: String, body: String) {
        let time = a.date?.formatted(date: .omitted, time: .shortened) ?? ""
        if kind == .recovered {
            return ("HealthShare 正常", "\(who)さんの心拍数は正常に戻りました")
        }
        let label = a.level == .danger ? "危険" : "注意"
        let dir = a.direction == .low ? "低い" : "高い"
        let bpm = a.bpm.map(String.init) ?? "--"
        if !a.ongoing {
            return ("HealthShare \(label)", "\(who)さんの心拍数が \(time) ごろ \(bpm) bpm まで\(dir)状態になりました（現在は落ち着いています）")
        }
        let lasting = (a.minutes ?? 0) >= 1 ? "\(a.minutes!)分以上続いています" : "直近の計測"
        let prefix = kind == .reminder ? "続いています: " : ""
        return ("HealthShare \(label)", "\(prefix)\(who)さんの心拍数が \(bpm) bpm と\(dir)状態です（\(lasting)・\(time)）")
    }
}
