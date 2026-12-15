import Foundation

/// 履歴の表示期間。Web の TIME_RANGES（web/src/heart-rate.js）と同じ区切り。
enum HistoryRange: String, CaseIterable, Identifiable {
    case hour1 = "1h"
    case hour6 = "6h"
    case day1 = "24h"
    case day7 = "7d"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .hour1: return "1時間"
        case .hour6: return "6時間"
        case .day1: return "24時間"
        case .day7: return "7日間"
        }
    }

    var duration: TimeInterval {
        switch self {
        case .hour1: return 60 * 60
        case .hour6: return 6 * 60 * 60
        case .day1: return 24 * 60 * 60
        case .day7: return 7 * 24 * 60 * 60
        }
    }
}

/// グラフに描く 1 件の心拍
struct HeartRatePoint: Identifiable, Equatable {
    let id: String
    let bpm: Int
    let date: Date

    var status: HeartRateStatus { HeartRateStatus(bpm: bpm) }
}

/// 平均・最大・最小・件数（Web の computeStats と同じ）
struct HeartRateStats: Equatable {
    let average: Int?
    let max: Int?
    let min: Int?
    let count: Int
    let abnormalCount: Int

    init(_ points: [HeartRatePoint]) {
        let values = points.map(\.bpm)
        count = values.count
        abnormalCount = points.filter { $0.status.isAbnormal }.count
        if values.isEmpty {
            average = nil
            max = nil
            min = nil
        } else {
            average = Int((Double(values.reduce(0, +)) / Double(values.count)).rounded())
            max = values.max()
            min = values.min()
        }
    }
}

enum HeartRateHistory {
    /// 1 回に読む最大件数（Web の MAX_READINGS と同じ。無料枠の読み取り回数を守るため）
    static let maxReadings = 3000

    /// 期間内の点だけを残す（points は時刻の昇順）
    static func filter(_ points: [HeartRatePoint], range: HistoryRange, now: Date = Date()) -> [HeartRatePoint] {
        let cutoff = now.addingTimeInterval(-range.duration)
        return points.filter { $0.date >= cutoff }
    }

    /// 点が多すぎるとグラフが重くなるので間引く。注意・危険の点は必ず残す。
    static func downsample(_ points: [HeartRatePoint], maxPoints: Int = 600) -> [HeartRatePoint] {
        guard maxPoints > 0, points.count > maxPoints else { return points }
        let step = Int((Double(points.count) / Double(maxPoints)).rounded(.up))
        return points.enumerated().compactMap { index, point in
            (index % step == 0 || index == points.count - 1 || point.status.isAbnormal) ? point : nil
        }
    }

    /// グラフの縦軸。閾値（50〜100）が常に見えるように少し広めに取る
    static func yDomain(for points: [HeartRatePoint]) -> ClosedRange<Int> {
        let lowest = points.map(\.bpm).min() ?? HeartRateThresholds.low
        let highest = points.map(\.bpm).max() ?? HeartRateThresholds.high
        let lower = Swift.max(0, Swift.min(HeartRateThresholds.criticalLow, lowest - 5))
        let upper = Swift.max(HeartRateThresholds.high + 20, highest + 5)
        return lower...upper
    }
}
