import Foundation

/// Firestore に書き込む心拍を選ぶ（大量書き込み対策）。
///
/// - ドキュメントは 1 人 1 分に 1 件（ID = ユーザー ID + 分の通し番号。ルールで強制）
/// - 同じ分に複数あるときは、正常範囲から一番遠い値を残す（異常を取りこぼさない）
/// - 正常な値は 5 分に 1 件まで間引く（異常な値と、異常→正常に戻った最初の値は必ず残す）
///
/// 運動中は Apple Watch が数秒おきに心拍を記録するため、そのまま送ると 1 日に数千件になる。
enum HeartRateSampling {
    static let normalInterval: TimeInterval = 5 * 60
    /// これより古い心拍は送らない。ルールは 2 日前までしか受け付けないので、端末の時計のずれを見込んで少し短くする
    static let maxAge: TimeInterval = 2 * 24 * 60 * 60 - 10 * 60

    struct Sample: Equatable {
        let bpm: Int
        let date: Date
        var motion: String? = nil
    }

    /// 分の通し番号（UNIX 時刻 ÷ 60 の切り捨て）。ルールの math.floor(timestamp / 60000) と同じ
    static func minuteIndex(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 / 60).rounded(.down))
    }

    /// ドキュメント ID。firestore.rules の heartRates の ID 規則と同じ
    static func documentId(userId: String, date: Date) -> String {
        "\(userId)_\(minuteIndex(date))"
    }

    private static func distance(_ bpm: Int) -> Int {
        if bpm <= HeartRateThresholds.low { return HeartRateThresholds.low - bpm }
        if bpm >= HeartRateThresholds.high { return bpm - HeartRateThresholds.high }
        return 0
    }

    /// 送る心拍を選ぶ。
    /// - Parameters:
    ///   - samples: 新しく届いた心拍（順不同）
    ///   - lastKept: 前回送った心拍（間引きの基準）
    /// - Returns: 時刻順の、送るべき心拍
    static func select(_ samples: [Sample], after lastKept: Sample? = nil, now: Date = Date()) -> [Sample] {
        // 1. 分ごとに、正常範囲から一番遠い値（同じなら新しいほう）を 1 件
        var perMinute: [Int64: Sample] = [:]
        let oldest = now.addingTimeInterval(-maxAge)
        for s in samples where (20...250).contains(s.bpm) && s.date >= oldest {
            let key = minuteIndex(s.date)
            if let current = perMinute[key] {
                let better = distance(s.bpm) > distance(current.bpm)
                    || (distance(s.bpm) == distance(current.bpm) && s.date > current.date)
                if better { perMinute[key] = s }
            } else {
                perMinute[key] = s
            }
        }
        let ordered = perMinute.values.sorted { $0.date < $1.date }

        // 2. 正常な値は 5 分に 1 件まで
        var result: [Sample] = []
        var previous = lastKept
        var lastNormalKept = lastKept.flatMap { HeartRateStatus(bpm: $0.bpm) == .normal ? $0.date : nil }
        for s in ordered {
            let status = HeartRateStatus(bpm: s.bpm)
            let previousAbnormal = previous.map { HeartRateStatus(bpm: $0.bpm).isAbnormal } ?? false
            if status.isAbnormal || previousAbnormal {
                result.append(s)
                if !status.isAbnormal { lastNormalKept = s.date }
            } else if let last = lastNormalKept, s.date.timeIntervalSince(last) < normalInterval {
                continue
            } else {
                result.append(s)
                lastNormalKept = s.date
            }
            previous = s
        }
        return result
    }
}
