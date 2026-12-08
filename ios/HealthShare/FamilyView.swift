import SwiftUI

/// 家族共有の画面：見守っている人の心拍、招待コードの発行・参加、共有の解除
struct FamilyView: View {
    @EnvironmentObject private var family: FamilyStore
    @EnvironmentObject private var notifier: AlertNotifier

    @State private var codeInput = ""
    @State private var isJoining = false
    @State private var isCreatingInvite = false
    @State private var pendingRemoval: PendingRemoval?

    var body: some View {
        NavigationStack {
            List {
                watchingSection
                joinSection
                notificationSection
                inviteSection
                viewersSection

                if let error = family.errorMessage {
                    Section("エラー") {
                        Text(error).foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle("家族")
            .confirmationDialog(
                pendingRemoval?.title ?? "",
                isPresented: Binding(
                    get: { pendingRemoval != nil },
                    set: { if !$0 { pendingRemoval = nil } }
                ),
                titleVisibility: .visible,
                presenting: pendingRemoval
            ) { removal in
                Button(removal.actionLabel, role: .destructive) {
                    Task { await family.removeSharing(id: removal.sharingId) }
                }
            }
        }
    }

    // MARK: - 見守っている人

    private var watchingSection: some View {
        Section {
            if family.watching.isEmpty {
                Text("まだいません。家族から招待コードをもらって下で入力してください。")
                    .foregroundStyle(.secondary)
            }
            ForEach(family.watching) { person in
                WatchedPersonRow(person: person)
                    .swipeActions {
                        Button("解除", role: .destructive) {
                            pendingRemoval = PendingRemoval(
                                sharingId: person.sharingId,
                                title: "\(person.name)さんの見守りをやめますか？",
                                actionLabel: "見守りをやめる"
                            )
                        }
                    }
            }
        } header: {
            Text("見守っている人")
        } footer: {
            if !family.watching.isEmpty {
                Text("左にスワイプすると見守りをやめられます。")
            }
        }
    }

    private var joinSection: some View {
        Section {
            HStack {
                TextField("招待コード（8文字）", text: $codeInput)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
                Button {
                    Task {
                        isJoining = true
                        if await family.acceptInvite(codeInput) { codeInput = "" }
                        isJoining = false
                    }
                } label: {
                    if isJoining { ProgressView() } else { Text("参加").bold() }
                }
                .disabled(codeInput.trimmingCharacters(in: .whitespaces).isEmpty || isJoining)
            }
        } header: {
            Text("家族の心拍を見る")
        }
    }

    @ViewBuilder
    private var notificationSection: some View {
        if !notifier.isAuthorized {
            Section {
                if notifier.canAsk {
                    Button {
                        Task { await notifier.requestAuthorization() }
                    } label: {
                        Label("異常時に通知を受け取る", systemImage: "bell.badge")
                    }
                } else if let url = URL(string: UIApplication.openSettingsURLString) {
                    Link(destination: url) {
                        Label("設定アプリで通知をオンにする", systemImage: "bell.slash")
                    }
                }
            } footer: {
                Text("見守っている人の心拍が「注意」「危険」になると通知します。")
            }
        }
    }

    // MARK: - 自分の心拍を見せる

    private var inviteSection: some View {
        Section {
            ForEach(family.invites) { invite in
                InviteRow(invite: invite)
                    .swipeActions {
                        Button("取消", role: .destructive) {
                            Task { await family.deleteInvite(invite) }
                        }
                    }
            }
            Button {
                Task {
                    isCreatingInvite = true
                    await family.createInvite()
                    isCreatingInvite = false
                }
            } label: {
                HStack {
                    Label("招待コードを発行", systemImage: "qrcode")
                    if isCreatingInvite {
                        Spacer()
                        ProgressView()
                    }
                }
            }
            .disabled(isCreatingInvite)
        } header: {
            Text("自分の心拍を見せる")
        } footer: {
            Text("コードは24時間有効です。見守ってほしい人に伝えて、その人のアプリ（または Web）で入力してもらってください。")
        }
    }

    private var viewersSection: some View {
        Section("自分の心拍を見ている人") {
            if family.viewers.isEmpty {
                Text("まだいません").foregroundStyle(.secondary)
            }
            ForEach(family.viewers) { viewer in
                Text(viewer.name)
                    .swipeActions {
                        Button("解除", role: .destructive) {
                            pendingRemoval = PendingRemoval(
                                sharingId: viewer.id,
                                title: "\(viewer.name)さんへの共有を解除しますか？",
                                actionLabel: "共有を解除"
                            )
                        }
                    }
            }
        }
    }
}

private struct PendingRemoval: Equatable {
    let sharingId: String
    let title: String
    let actionLabel: String
}

// MARK: - 行

private struct WatchedPersonRow: View {
    let person: WatchedPerson

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(person.name).font(.headline)
                Text(caption)
                    .font(.caption)
                    .foregroundStyle(person.isStale ? Color.orange : Color.secondary)
            }
            Spacer()
            if let latest = person.latest, let status = person.status {
                VStack(alignment: .trailing, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 2) {
                        Text("\(latest.bpm)")
                            .font(.title2.bold())
                            .monospacedDigit()
                        Text("bpm").font(.caption).foregroundStyle(.secondary)
                    }
                    Text(status.label)
                        .font(.caption.bold())
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(status.color.opacity(0.15), in: Capsule())
                        .foregroundStyle(status.color)
                }
            } else {
                Text("--").font(.title2.bold()).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    private var caption: String {
        guard let latest = person.latest else { return "まだデータがありません" }
        let time = latest.date.formatted(date: .abbreviated, time: .shortened)
        return person.isStale ? "⚠️ 30分以上更新なし · \(time)" : time
    }
}

private struct InviteRow: View {
    let invite: Invite

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(invite.id)
                    .font(.title3.monospaced().bold())
                    .textSelection(.enabled)
                Text("\(invite.expiresAt.formatted(date: .abbreviated, time: .shortened)) まで")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            ShareLink(item: "HealthShare の招待コード: \(invite.id)（24時間有効）") {
                Image(systemName: "square.and.arrow.up")
            }
            .buttonStyle(.borderless)
        }
    }
}
