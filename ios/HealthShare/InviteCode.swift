import Foundation

/// 家族共有の招待コード。Web 側の web/src/heart-rate.js と同じ規則にすること
/// （紛らわしい I O 0 1 を除いた 8 文字。firestore.rules でも形式を検証している）。
enum InviteCode {
    static let alphabet = Array("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
    static let length = 8
    /// 招待コードの有効期間（ルールでは 25 時間以内を許可）
    static let ttl: TimeInterval = 24 * 60 * 60

    static func generate() -> String {
        var generator = SystemRandomNumberGenerator()
        return String((0..<length).map { _ in alphabet.randomElement(using: &generator)! })
    }

    static func normalize(_ input: String) -> String {
        input.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    static func isValid(_ code: String) -> Bool {
        code.count == length && code.allSatisfy { alphabet.contains($0) }
    }

    /// 共有ドキュメントの ID（閲覧者_所有者）。ルール側と同じ規則
    static func sharingDocId(viewerId: String, ownerId: String) -> String {
        "\(viewerId)_\(ownerId)"
    }
}
