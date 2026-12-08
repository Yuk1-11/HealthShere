import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// デザイントークン。Web 側の web/src/tokens.css と同じ色を使う。
/// iPhone はライト/ダークに自動で追従し、Apple Watch は常にダーク側の色を使う。
enum Theme {
    // アクセント（操作色）と心臓
    static let accent = adaptive(light: 0x0F766E, dark: 0x2DD4BF)
    static let onAccent = adaptive(light: 0xFFFFFF, dark: 0x04201D)
    static let heart = adaptive(light: 0xE5484D, dark: 0xFF6369)

    // 状態（色だけでなく文字ラベルも必ず併記する）
    static let ok = adaptive(light: 0x16A34A, dark: 0x22C55E)
    static let okText = adaptive(light: 0x166534, dark: 0x86EFAC)
    static let warn = adaptive(light: 0xD97706, dark: 0xF59E0B)
    static let warnText = adaptive(light: 0x92400E, dark: 0xFCD34D)
    static let danger = adaptive(light: 0xDC2626, dark: 0xEF4444)
    static let dangerText = adaptive(light: 0x991B1B, dark: 0xFCA5A5)

    // 面
    static let background = adaptive(light: 0xF6F7F9, dark: 0x0F1115)
    static let surface = adaptive(light: 0xFFFFFF, dark: 0x171A21)
    static let surface2 = adaptive(light: 0xF1F3F6, dark: 0x1F232C)
    static let border = adaptive(light: 0xE4E7EC, dark: 0x2A2F3A)

    // 角丸
    static let radiusSmall: CGFloat = 8
    static let radiusMedium: CGFloat = 12
    static let radiusLarge: CGFloat = 16

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        #if os(watchOS)
        return Color(hex: dark)
        #else
        return Color(uiColor: UIColor { traits in
            UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light)
        })
        #endif
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

#if canImport(UIKit) && !os(watchOS)
extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}
#endif

extension HeartRateStatus {
    /// 塗り・アイコン用の色
    var color: Color {
        switch self {
        case .normal: return Theme.ok
        case .warning: return Theme.warn
        case .danger: return Theme.danger
        }
    }

    /// 淡い背景の上に置く文字色（コントラスト確保用）
    var textColor: Color {
        switch self {
        case .normal: return Theme.okText
        case .warning: return Theme.warnText
        case .danger: return Theme.dangerText
        }
    }

    /// 色が見分けにくい人向けに、形でも区別できるアイコン
    var symbolName: String {
        switch self {
        case .normal: return "checkmark.circle.fill"
        case .warning: return "exclamationmark.triangle.fill"
        case .danger: return "exclamationmark.octagon.fill"
        }
    }
}

/// 「● 正常」のような状態バッジ。色 + アイコン + 文字で伝える。
struct StatusBadge: View {
    let status: HeartRateStatus?
    var stale = false

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.caption.weight(.semibold))
            .labelStyle(.titleAndIcon)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(foreground)
            .background(tint.opacity(0.16), in: Capsule())
            .accessibilityLabel("状態: \(text)")
    }

    private var text: String {
        if stale { return "途絶" }
        return status?.label ?? "不明"
    }

    private var symbol: String {
        if stale { return "clock.badge.exclamationmark" }
        return status?.symbolName ?? "questionmark.circle"
    }

    private var tint: Color {
        if stale { return Theme.warn }
        return status?.color ?? .secondary
    }

    private var foreground: Color {
        if stale { return Theme.warnText }
        return status?.textColor ?? .secondary
    }
}

/// 経過時間の短い表記（Web の formatRelativeTime と同じ区切り）
enum RelativeTime {
    static func string(from date: Date, now: Date = .now) -> String {
        let minutes = Int(now.timeIntervalSince(date) / 60)
        switch minutes {
        case ..<1: return "たった今"
        case ..<60: return "\(minutes)分前"
        case ..<(60 * 24): return "\(minutes / 60)時間前"
        default: return "\(minutes / (60 * 24))日前"
        }
    }
}
