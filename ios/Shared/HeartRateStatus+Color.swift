import SwiftUI

extension HeartRateStatus {
    var color: Color {
        switch self {
        case .normal: return .green
        case .warning: return .orange
        case .danger: return .red
        }
    }
}
