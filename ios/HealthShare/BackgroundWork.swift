import Foundation
import BackgroundTasks
import FirebaseFirestore

/// 古い心拍データの削除。Cloud Functions（有料プラン）を使わず、本人の端末が 1 日 1 回行う。
/// 保存期間は Web 側の RETENTION_DAYS（web/src/heart-rate.js）と揃えること。
enum RetentionCleaner {
    static let retentionDays = 90
    private static let batchSize = 400
    /// 1 回あたりの上限（無料枠の削除回数を使い過ぎないように）
    private static let maxBatches = 5

    static func purgeIfNeeded(userId: String) async {
        let key = "retention.lastPurge.\(userId)"
        if let last = UserDefaults.standard.object(forKey: key) as? Date,
           Date().timeIntervalSince(last) < 24 * 60 * 60 {
            return
        }
        let cutoff = Date().addingTimeInterval(-Double(retentionDays) * 24 * 60 * 60)
        let db = Firestore.firestore()
        do {
            var deleted = 0
            for _ in 0..<maxBatches {
                let snap = try await db.collection("heartRates")
                    .whereField("userId", isEqualTo: userId)
                    .whereField("timestamp", isLessThan: Timestamp(date: cutoff))
                    .order(by: "timestamp", descending: true)
                    .limit(to: batchSize)
                    .getDocuments()
                if snap.documents.isEmpty { break }
                let batch = db.batch()
                snap.documents.forEach { batch.deleteDocument($0.reference) }
                try await batch.commit()
                deleted += snap.documents.count
                if snap.documents.count < batchSize { break }
            }
            UserDefaults.standard.set(Date(), forKey: key)
            if deleted > 0 { Log.sync.info("\(retentionDays, privacy: .public)日より古い心拍データを \(deleted, privacy: .public) 件削除しました") }
        } catch {
            Log.sync.error("古い心拍データの削除に失敗: \(error.localizedDescription)")
        }
    }
}

/// バックグラウンド更新（BGAppRefreshTask）。
/// iOS が許したタイミング（おおむね 15 分以上の間隔・保証なし）で起こされ、
/// ヘルスケアの同期・見守り相手の異常チェック・古いデータの削除を行う。
enum BackgroundRefresh {
    static var identifier: String {
        (Bundle.main.bundleIdentifier ?? "healthshare") + ".refresh"
    }

    /// application(_:didFinishLaunchingWithOptions:) の中で呼ぶこと
    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            handle(task)
        }
    }

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            // シミュレーターでは常に失敗する
            Log.app.error("バックグラウンド更新の予約に失敗: \(error.localizedDescription)")
        }
    }

    private static func handle(_ task: BGAppRefreshTask) {
        schedule() // 次回分を予約
        let work = Task { @MainActor in
            await MonitorStore.shared.performBackgroundRefresh()
            task.setTaskCompleted(success: !Task.isCancelled)
        }
        task.expirationHandler = {
            work.cancel()
        }
    }
}
