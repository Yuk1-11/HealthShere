import Foundation
import FirebaseFirestore

/// 見守っている人
struct WatchedPerson: Identifiable, Equatable {
    let id: String          // 心拍の持ち主の UID
    var sharingId: String
    var name: String
    var latest: LatestReading?

    var status: HeartRateStatus? { latest.map { HeartRateStatus(bpm: $0.bpm) } }

    /// 30 分以上データが届いていない（Web と同じ基準）
    var isStale: Bool {
        guard let latest else { return true }
        return Date().timeIntervalSince(latest.date) > 30 * 60
    }
}

struct LatestReading: Equatable {
    let id: String
    let bpm: Int
    let date: Date
    var motion: String? = nil

    init?(_ doc: DocumentSnapshot) {
        guard let bpm = (doc.get("heartRate") as? NSNumber)?.intValue,
              let ts = doc.get("timestamp") as? Timestamp else { return nil }
        self.id = doc.documentID
        self.bpm = bpm
        self.date = ts.dateValue()
        self.motion = doc.get("motionContext") as? String
    }

    var policyReading: HeartRateAlertPolicy.Reading {
        .init(id: id, bpm: bpm, date: date, motion: motion)
    }
}

/// 自分の心拍を見ている人
struct Viewer: Identifiable, Equatable {
    let id: String          // sharing ドキュメント ID
    let name: String
}

/// 発行中の招待コード
struct Invite: Identifiable, Equatable {
    let id: String          // コード
    let expiresAt: Date
}

/// 家族共有（招待コード方式）。Web 版の web/src/sharing.js と同じデータを扱う。
@MainActor
final class FamilyStore: ObservableObject {
    @Published private(set) var watching: [WatchedPerson] = []
    @Published private(set) var viewers: [Viewer] = []
    @Published private(set) var invites: [Invite] = []
    @Published var errorMessage: String?

    private var db: Firestore { Firestore.firestore() }
    private var listeners: [ListenerRegistration] = []
    private var readingListeners: [String: ListenerRegistration] = [:]
    private var userId: String?
    private var userName = ""

    // MARK: - 購読

    func start(userId: String, userName: String) {
        guard self.userId != userId else { return }
        stop()
        self.userId = userId
        self.userName = String(userName.prefix(254))

        listeners.append(
            db.collection("sharing").whereField("viewerId", isEqualTo: userId)
                .addSnapshotListener { [weak self] snap, error in
                    Task { @MainActor in self?.applyWatching(snap, error) }
                }
        )
        listeners.append(
            db.collection("sharing").whereField("ownerId", isEqualTo: userId)
                .addSnapshotListener { [weak self] snap, error in
                    Task { @MainActor in self?.applyViewers(snap, error) }
                }
        )
        listeners.append(
            db.collection("invites").whereField("ownerId", isEqualTo: userId)
                .addSnapshotListener { [weak self] snap, error in
                    Task { @MainActor in self?.applyInvites(snap, error) }
                }
        )
    }

    func stop() {
        listeners.forEach { $0.remove() }
        listeners.removeAll()
        readingListeners.values.forEach { $0.remove() }
        readingListeners.removeAll()
        watching = []
        viewers = []
        invites = []
        userId = nil
    }

    private func applyWatching(_ snap: QuerySnapshot?, _ error: Error?) {
        guard let snap else {
            if let error { errorMessage = "共有の取得に失敗しました: \(error.localizedDescription)" }
            return
        }
        let shares: [(sharingId: String, ownerId: String, name: String)] = snap.documents.compactMap { doc in
            guard let ownerId = doc.get("ownerId") as? String else { return nil }
            let name = (doc.get("ownerName") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "共有相手"
            return (sharingId: doc.documentID, ownerId: ownerId, name: name)
        }
        let ids = Set(shares.map(\.ownerId))

        // 共有が外れた人の購読をやめる
        for (uid, listener) in readingListeners where !ids.contains(uid) {
            listener.remove()
            readingListeners[uid] = nil
            AlertNotifier.shared.forget(ownerId: uid)
        }

        watching = shares.map { share in
            var person = watching.first { $0.id == share.ownerId }
                ?? WatchedPerson(id: share.ownerId, sharingId: share.sharingId, name: share.name, latest: nil)
            person.sharingId = share.sharingId
            person.name = share.name
            return person
        }
        .sorted { $0.name < $1.name }

        for uid in ids where readingListeners[uid] == nil {
            listenLatest(ownerId: uid)
        }
    }

    /// 異常判定に使う直近の記録の件数。1 分 1 件なので 30 分ぶんより少し多めに取る
    static let recentLimit = 40

    private func listenLatest(ownerId: String) {
        readingListeners[ownerId] = recentQuery(ownerId: ownerId)
            .addSnapshotListener { [weak self] snap, error in
                Task { @MainActor in self?.applyLatest(ownerId: ownerId, snap, error) }
            }
    }

    /// 直近の記録（新しい順）。先頭が最新値。まとめて届いた記録の途中にある異常も判定できるよう、1 件ではなく複数取る
    private func recentQuery(ownerId: String) -> Query {
        db.collection("heartRates")
            .whereField("userId", isEqualTo: ownerId)
            .order(by: "timestamp", descending: true)
            .limit(to: Self.recentLimit)
    }

    private func applyLatest(ownerId: String, _ snap: QuerySnapshot?, _ error: Error?) {
        if let error {
            Log.family.error("心拍の購読エラー: \(ownerId, privacy: .private(mask: .hash)) \(error.localizedDescription)")
            return
        }
        let readings = snap?.documents.compactMap(LatestReading.init) ?? []
        guard let latest = readings.first,
              let index = watching.firstIndex(where: { $0.id == ownerId }) else { return }
        watching[index].latest = latest
        AlertNotifier.shared.evaluate(ownerId: ownerId, name: watching[index].name,
                                      readings: readings.map(\.policyReading))
    }

    private func applyViewers(_ snap: QuerySnapshot?, _ error: Error?) {
        guard let snap else { return }
        viewers = snap.documents.map { doc in
            let name = (doc.get("viewerName") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "（名前未設定）"
            return Viewer(id: doc.documentID, name: name)
        }
    }

    private func applyInvites(_ snap: QuerySnapshot?, _ error: Error?) {
        guard let snap else { return }
        let now = Date()
        invites = snap.documents.compactMap { doc in
            guard let expires = (doc.get("expiresAt") as? Timestamp)?.dateValue(), expires > now else { return nil }
            return Invite(id: doc.documentID, expiresAt: expires)
        }
        .sorted { $0.expiresAt > $1.expiresAt }
    }

    // MARK: - 操作

    /// 連続実行の間隔（秒）。firestore.rules の cooldownSeconds と同じ値
    private enum Cooldown {
        static let invite = 10
        static let join = 5
    }

    /// 操作の実行時刻を記録する（ルールが同じバッチでの更新を要求する）
    private func touchRateLimit(_ batch: WriteBatch, userId: String, action: String) {
        let ref = db.collection("rateLimits").document(userId).collection("actions").document(action)
        batch.setData(["at": FieldValue.serverTimestamp()], forDocument: ref)
    }

    private static func isPermissionDenied(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == FirestoreErrorDomain && ns.code == FirestoreErrorCode.permissionDenied.rawValue
    }

    /// 招待コードを発行する（24 時間有効・1 回だけ使える）
    func createInvite() async {
        guard let userId else { return }
        let code = InviteCode.generate()
        let batch = db.batch()
        batch.setData([
            "ownerId": userId,
            "ownerName": userName,
            "createdAt": FieldValue.serverTimestamp(),
            "expiresAt": Timestamp(date: Date().addingTimeInterval(InviteCode.ttl))
        ], forDocument: db.collection("invites").document(code))
        touchRateLimit(batch, userId: userId, action: "invite")
        do {
            try await batch.commit()
            errorMessage = nil
        } catch {
            errorMessage = Self.isPermissionDenied(error)
                ? "続けて発行できません。\(Cooldown.invite)秒ほど待ってからお試しください"
                : "招待コードを発行できませんでした: \(error.localizedDescription)"
        }
    }

    func deleteInvite(_ invite: Invite) async {
        do {
            try await db.collection("invites").document(invite.id).delete()
        } catch {
            errorMessage = "招待コードを取り消せませんでした: \(error.localizedDescription)"
        }
    }

    /// 招待コードを使って相手の心拍を見られるようにする。成功したら true
    func acceptInvite(_ rawCode: String) async -> Bool {
        guard let userId else { return false }
        let code = InviteCode.normalize(rawCode)
        guard InviteCode.isValid(code) else {
            errorMessage = "招待コードは8文字の英数字です"
            return false
        }
        do {
            let invite = try await db.collection("invites").document(code).getDocument()
            guard invite.exists, let ownerId = invite.get("ownerId") as? String else {
                errorMessage = "招待コードが見つかりません（使用済みか、取り消された可能性があります）"
                return false
            }
            guard ownerId != userId else {
                errorMessage = "自分の招待コードは使えません"
                return false
            }
            guard let expires = (invite.get("expiresAt") as? Timestamp)?.dateValue(), expires > Date() else {
                errorMessage = "招待コードの有効期限が切れています"
                return false
            }
            let ownerName = invite.get("ownerName") as? String ?? ""
            let docId = InviteCode.sharingDocId(viewerId: userId, ownerId: ownerId)
            let shareRef = db.collection("sharing").document(docId)
            if (try? await shareRef.getDocument().exists) == true {
                errorMessage = "\(ownerName.isEmpty ? "この人" : ownerName)さんはすでに見守っています"
                return false
            }
            let batch = db.batch()
            batch.setData([
                "ownerId": ownerId,
                "ownerName": ownerName,
                "viewerId": userId,
                "viewerName": userName,
                "inviteCode": code,
                "createdAt": FieldValue.serverTimestamp()
            ], forDocument: shareRef)
            batch.deleteDocument(invite.reference) // 使い捨て
            touchRateLimit(batch, userId: userId, action: "join")
            try await batch.commit()
            errorMessage = nil
            return true
        } catch {
            errorMessage = Self.isPermissionDenied(error)
                ? "参加できませんでした。招待コードが使用済みか、続けて操作しています（\(Cooldown.join)秒ほど待ってからお試しください）"
                : "参加できませんでした: \(error.localizedDescription)"
            return false
        }
    }

    /// 共有を解除する（見守る側・見せる側のどちらからでも）
    func removeSharing(id: String) async {
        do {
            try await db.collection("sharing").document(id).delete()
        } catch {
            errorMessage = "共有を解除できませんでした: \(error.localizedDescription)"
        }
    }

    // MARK: - バックグラウンド更新

    /// 見守っている人の最新値を 1 回だけ取得し、異常なら通知する（BGAppRefreshTask から呼ぶ）
    private var lastCheck: Date = .distantPast

    /// 自分の心拍の同期などでアプリがバックグラウンドで起きたついでに確認する（5 分に 1 回まで）。
    /// iOS のバックグラウンド更新だけだと間隔が長く保証もないので、起きる機会を増やす。
    func checkIfDue(userId: String) async {
        guard Date().timeIntervalSince(lastCheck) >= 5 * 60 else { return }
        await checkOnce(userId: userId)
    }

    func checkOnce(userId: String) async {
        lastCheck = Date()
        do {
            let shares = try await db.collection("sharing")
                .whereField("viewerId", isEqualTo: userId)
                .getDocuments()
            for share in shares.documents {
                guard let ownerId = share.get("ownerId") as? String else { continue }
                let name = (share.get("ownerName") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "共有相手"
                // バックグラウンドの確認は何度も走るので、判定に使う直近 30 分ぶんだけ読む（読み取り件数の節約）
                let since = Timestamp(date: Date().addingTimeInterval(-HeartRateAlertPolicy.window))
                let snap = try await recentQuery(ownerId: ownerId)
                    .whereField("timestamp", isGreaterThanOrEqualTo: since)
                    .getDocuments()
                let readings = snap.documents.compactMap(LatestReading.init)
                guard let latest = readings.first else { continue }
                if let index = watching.firstIndex(where: { $0.id == ownerId }) {
                    watching[index].latest = latest
                }
                AlertNotifier.shared.evaluate(ownerId: ownerId, name: name,
                                              readings: readings.map(\.policyReading))
            }
        } catch {
            Log.family.error("バックグラウンド確認に失敗: \(error.localizedDescription)")
        }
    }
}
