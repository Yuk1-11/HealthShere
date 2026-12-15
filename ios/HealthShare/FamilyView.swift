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
                if let error = family.errorMessage {
                    Section {
                        NoticeBanner(kind: .error, text: error)
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }
                watchingSection
                joinSection
                notificationSection
                inviteSection
                viewersSection

            }
            .listStyle(.insetGrouped)
            .themedListBackground()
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
                EmptyRow(symbol: "person.2",
                         text: "まだいません。家族から招待コードをもらって、下で入力してください。")
                    .cardRow()
            }
            ForEach(family.watching) { person in
                NavigationLink {
                    HeartRateHistoryView(ownerId: person.id, name: person.name)
                } label: {
                    TimelineView(.periodic(from: .now, by: 60)) { context in
                        WatchedPersonRow(person: person, now: context.date)
                    }
                }
                    .cardRow()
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
                Text("タップすると履歴とグラフ、左にスワイプすると見守りの解除ができます。")
            }
        }
    }

    private var joinSection: some View {
        Section {
            HStack(spacing: 10) {
                TextField("例: AB3D5F7H", text: $codeInput)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
                    .accessibilityLabel("招待コード（8文字）")
                    .modifier(FieldBackground())
                Button {
                    Task {
                        isJoining = true
                        if await family.acceptInvite(codeInput) { codeInput = "" }
                        isJoining = false
                    }
                } label: {
                    if isJoining { ProgressView().tint(Theme.onAccent) } else { Text("追加") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .frame(width: 88)
                .disabled(codeInput.trimmingCharacters(in: .whitespaces).isEmpty || isJoining)
            }
            .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
            .cardRow()
        } header: {
            Text("家族の心拍を見る")
        } footer: {
            Text("相手から受け取った 8 文字の招待コードを入力してください。")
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
                    .cardRow()
                } else if let url = URL(string: UIApplication.openSettingsURLString) {
                    Link(destination: url) {
                        Label("設定アプリで通知をオンにする", systemImage: "bell.slash")
                    }
                    .cardRow()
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
                    .cardRow()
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
                    if isCreatingInvite {
                        ProgressView().tint(Theme.onAccent)
                    } else {
                        Label("招待コードを発行", systemImage: "plus")
                    }
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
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
                EmptyRow(symbol: "eye", text: "まだいません")
                    .cardRow()
            }
            ForEach(family.viewers) { viewer in
                HStack(spacing: 12) {
                    Avatar(name: viewer.name)
                    Text(viewer.name)
                }
                .cardRow()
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

/// 名前の頭文字を丸で表示する
struct Avatar: View {
    let name: String

    var body: some View {
        Text(String(name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Theme.accent)
            .frame(width: 36, height: 36)
            .background(Theme.accent.opacity(0.14), in: Circle())
            .accessibilityHidden(true)
    }
}

private struct EmptyRow: View {
    let symbol: String
    let text: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .foregroundStyle(.secondary)
                .frame(width: 36)
                .accessibilityHidden(true)
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// 見守っている人のカード（Web の person card と同じ構成）
private struct WatchedPersonRow: View {
    let person: WatchedPerson
    let now: Date

    private var isStale: Bool {
        guard let latest = person.latest else { return true }
        return now.timeIntervalSince(latest.date) > 30 * 60
    }

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: person.name)
            VStack(alignment: .leading, spacing: 4) {
                Text(person.name)
                    .font(.headline)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    if person.latest != nil {
                        StatusBadge(status: person.status, stale: isStale)
                    }
                    Text(caption)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(person.latest.map { "\($0.bpm)" } ?? "--")
                    .font(.system(.title, design: .rounded).weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(bpmColor)
                Text("bpm").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }

    private var bpmColor: Color {
        guard !isStale, let status = person.status, status.isAbnormal else {
            return isStale ? .secondary : .primary
        }
        return status.textColor
    }

    private var caption: String {
        guard let latest = person.latest else { return "まだデータがありません" }
        return RelativeTime.string(from: latest.date, now: now)
    }
}

private struct InviteRow: View {
    let invite: Invite

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(formatted)
                    .font(.system(.title2, design: .monospaced).weight(.bold))
                    .foregroundStyle(Theme.accent)
                    .textSelection(.enabled)
                    .accessibilityLabel("招待コード \(invite.id.map(String.init).joined(separator: " "))")
                Label("\(invite.expiresAt.formatted(date: .abbreviated, time: .shortened)) まで有効", systemImage: "clock")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            ShareLink(item: "HealthShare の招待コード: \(invite.id)（24時間有効）") {
                Image(systemName: "square.and.arrow.up")
                    .font(.body.weight(.semibold))
                    .frame(width: 44, height: 44)
                    .background(Theme.accent.opacity(0.14), in: Circle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("招待コードを送る")
        }
        .padding(.vertical, 4)
    }

    /// Web と同じく 4 文字ずつ区切って読みやすくする
    private var formatted: String {
        guard invite.id.count == 8 else { return invite.id }
        return "\(invite.id.prefix(4))-\(invite.id.suffix(4))"
    }
}
