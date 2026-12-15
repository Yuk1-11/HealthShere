import Foundation
import FirebaseFirestore

/// 1 人分の心拍履歴をリアルタイムで購読する（Web ダッシュボードのグラフと同じクエリ）。
/// 自分の分も、共有されている家族の分も読める（firestore.rules の canView）。
@MainActor
final class HistoryStore: ObservableObject {
    /// 時刻の昇順
    @Published private(set) var points: [HeartRatePoint] = []
    @Published private(set) var isLoading = false
    @Published private(set) var errorMessage: String?

    private var listener: ListenerRegistration?
    private var key: String?

    func start(ownerId: String, range: HistoryRange) {
        let newKey = "\(ownerId)|\(range.rawValue)"
        guard newKey != key else { return }
        stop()
        key = newKey
        isLoading = true
        errorMessage = nil
        points = []

        let cutoff = Date().addingTimeInterval(-range.duration)
        listener = Firestore.firestore().collection("heartRates")
            .whereField("userId", isEqualTo: ownerId)
            .whereField("timestamp", isGreaterThanOrEqualTo: Timestamp(date: cutoff))
            .order(by: "timestamp", descending: true) // 既存の複合インデックス（userId ASC, timestamp DESC）
            .limit(to: HeartRateHistory.maxReadings)
            .addSnapshotListener { [weak self] snap, error in
                Task { @MainActor in self?.apply(snap, error, key: newKey) }
            }
    }

    func stop() {
        listener?.remove()
        listener = nil
        key = nil
    }

    private func apply(_ snap: QuerySnapshot?, _ error: Error?, key requestKey: String) {
        guard requestKey == key else { return } // 期間を切り替えた後に届いた古い結果は捨てる
        isLoading = false
        if let error {
            errorMessage = "履歴を取得できませんでした: \(error.localizedDescription)"
            return
        }
        guard let snap else { return }
        errorMessage = nil
        let descending: [HeartRatePoint] = snap.documents.compactMap { doc in
            guard let bpm = (doc.get("heartRate") as? NSNumber)?.intValue,
                  let timestamp = doc.get("timestamp") as? Timestamp else { return nil }
            return HeartRatePoint(id: doc.documentID, bpm: bpm, date: timestamp.dateValue())
        }
        points = Array(descending.reversed())
    }
}
