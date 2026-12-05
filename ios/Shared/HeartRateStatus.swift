import Foundation

/// 心拍数の閾値。Web 側の web/src/heart-rate.js と同じ値にすること。
enum HeartRateThresholds {
    static let criticalLow = 40
    static let low = 50
    static let high = 100
    static let criticalHigh = 150
}

enum HeartRateStatus: String, Codable {
    case normal
    case warning
    case danger

    init(bpm: Int) {
        if bpm <= HeartRateThresholds.criticalLow || bpm >= HeartRateThresholds.criticalHigh {
            self = .danger
        } else if bpm <= HeartRateThresholds.low || bpm >= HeartRateThresholds.high {
            self = .warning
        } else {
            self = .normal
        }
    }

    var label: String {
        switch self {
        case .normal: return "正常"
        case .warning: return "注意"
        case .danger: return "危険"
        }
    }

    var isAbnormal: Bool { self != .normal }
}
