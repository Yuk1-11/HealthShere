import SwiftUI

struct RootView: View {
    @EnvironmentObject private var auth: AuthManager

    var body: some View {
        Group {
            if !FirebaseBootstrap.isConfigured {
                SetupMissingView()
            } else if auth.user == nil {
                LoginView()
            } else {
                MainTabView()
            }
        }
        .tint(Theme.accent)
        .animation(.default, value: auth.user?.uid)
    }
}

// MARK: - 共通部品

/// ブランドマーク（Web の favicon と同じハート）
struct BrandMark: View {
    var size: CGFloat = 28

    var body: some View {
        Image(systemName: "heart.fill")
            .font(.system(size: size * 0.55, weight: .semibold))
            .foregroundStyle(Theme.heart)
            .frame(width: size, height: size)
            .background(Theme.heart.opacity(0.14), in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// 主操作ボタン（アクセント色の塗り）
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(Theme.onAccent)
            .background(Theme.accent, in: RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// 入力欄の見た目（枠つきの面）
struct FieldBackground: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous)
                    .strokeBorder(Theme.border)
            )
    }
}

/// エラーや注意を伝える帯
struct NoticeBanner: View {
    enum Kind { case info, warning, error }
    let kind: Kind
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .foregroundStyle(tint)
            Text(text)
                .font(.subheadline)
                .foregroundStyle(textColor)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var symbol: String {
        switch kind {
        case .info: return "checkmark.circle.fill"
        case .warning: return "exclamationmark.triangle.fill"
        case .error: return "exclamationmark.octagon.fill"
        }
    }

    private var tint: Color {
        switch kind {
        case .info: return Theme.accent
        case .warning: return Theme.warn
        case .error: return Theme.danger
        }
    }

    private var textColor: Color {
        switch kind {
        case .info: return .primary
        case .warning: return Theme.warnText
        case .error: return Theme.dangerText
        }
    }
}

extension View {
    /// List の行を Web のカードと同じ面の色にする
    func cardRow() -> some View {
        listRowBackground(Theme.surface)
    }

    /// 画面全体の背景を Web と同じ色にする
    func themedListBackground() -> some View {
        scrollContentBackground(.hidden)
            .background(Theme.background.ignoresSafeArea())
    }
}

// MARK: - 設定ファイルが無いとき

struct SetupMissingView: View {
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "gearshape.2.fill")
                .font(.system(size: 44))
                .foregroundStyle(Theme.warn)
                .accessibilityHidden(true)
            Text("Firebase の設定がありません")
                .font(.title2.bold())
            Text("Firebase コンソールから GoogleService-Info.plist をダウンロードし、ios/HealthShare/ に置いてから再ビルドしてください。")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.background.ignoresSafeArea())
    }
}

// MARK: - ログイン

struct LoginView: View {
    @EnvironmentObject private var auth: AuthManager
    @State private var email = ""
    @State private var password = ""
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var showPasswordReset = false
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 12) {
                    BrandMark(size: 72)
                    Text("HealthShare")
                        .font(.largeTitle.bold())
                    Text("Apple Watch の心拍を、家族とやさしく見守る")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding(.top, 48)

                VStack(alignment: .leading, spacing: 16) {
                    Text("ログイン")
                        .font(.title3.bold())

                    VStack(alignment: .leading, spacing: 6) {
                        Text("メールアドレス").font(.subheadline.weight(.medium))
                        TextField("メールアドレスを入力", text: $email)
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.next)
                            .focused($focus, equals: .email)
                            .onSubmit { focus = .password }
                            .modifier(FieldBackground())
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("パスワード").font(.subheadline.weight(.medium))
                        SecureField("パスワード", text: $password)
                            .textContentType(.password)
                            .submitLabel(.go)
                            .focused($focus, equals: .password)
                            .onSubmit { if canSubmit { Task { await signIn() } } }
                            .modifier(FieldBackground())
                    }

                    if let errorMessage {
                        NoticeBanner(kind: .error, text: errorMessage)
                    }

                    Button {
                        Task { await signIn() }
                    } label: {
                        if isLoading {
                            ProgressView().tint(Theme.onAccent)
                        } else {
                            Text("ログイン")
                        }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(!canSubmit)
                    .padding(.top, 4)

                    Button("パスワードをお忘れの方") { showPasswordReset = true }
                        .font(.subheadline)
                        .foregroundStyle(Theme.accent)
                        .frame(maxWidth: .infinity)
                }
                .padding(20)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusLarge, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Theme.radiusLarge, style: .continuous)
                        .strokeBorder(Theme.border)
                )

                Text("アカウントの作成は Web 版（ダッシュボード）から行えます。\n本アプリは医療機器ではありません。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.background.ignoresSafeArea())
        .sheet(isPresented: $showPasswordReset) {
            PasswordResetView(initialEmail: email)
        }
    }

    private var canSubmit: Bool {
        !email.isEmpty && !password.isEmpty && !isLoading
    }

    private func signIn() async {
        focus = nil
        isLoading = true
        defer { isLoading = false }
        do {
            try await auth.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
            errorMessage = nil
        } catch {
            errorMessage = AuthManager.message(for: error)
        }
    }
}

/// パスワード再設定メールの送信（Web 版と同じ文言・挙動）
struct PasswordResetView: View {
    @EnvironmentObject private var auth: AuthManager
    @Environment(\.dismiss) private var dismiss

    @State private var email: String
    @State private var isSending = false
    @State private var sent = false
    @State private var errorMessage: String?

    init(initialEmail: String) {
        _email = State(initialValue: initialEmail)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("メールアドレスを入力", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.send)
                        .onSubmit { if canSend { Task { await send() } } }
                } header: {
                    Text("メールアドレス")
                } footer: {
                    Text("登録したメールアドレスに、パスワードを設定し直すためのリンクを送ります。")
                }

                if sent {
                    Section {
                        NoticeBanner(kind: .info, text: "登録済みのメールアドレスであれば、再設定用のメールを送りました。メールのリンクから新しいパスワードを設定してください。")
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }
                if let errorMessage {
                    Section {
                        NoticeBanner(kind: .error, text: errorMessage)
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }

                Section {
                    Button {
                        Task { await send() }
                    } label: {
                        if isSending {
                            ProgressView().tint(Theme.onAccent)
                        } else {
                            Text(sent ? "もう一度送る" : "再設定メールを送る")
                        }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(!canSend)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            .navigationTitle("パスワードの再設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(sent ? "閉じる" : "キャンセル") { dismiss() }
                }
            }
        }
    }

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var canSend: Bool {
        !isSending && trimmedEmail.contains("@") && trimmedEmail.count >= 3
    }

    private func send() async {
        isSending = true
        defer { isSending = false }
        do {
            try await auth.sendPasswordReset(email: trimmedEmail)
            errorMessage = nil
            sent = true
        } catch {
            sent = false
            errorMessage = "送信できませんでした。しばらく待ってからお試しください。"
        }
    }
}

// MARK: - タブ

struct MainTabView: View {
    var body: some View {
        TabView {
            MonitorView()
                .tabItem { Label("自分", systemImage: "heart.fill") }
            FamilyView()
                .tabItem { Label("家族", systemImage: "person.2.fill") }
        }
    }
}

// MARK: - メイン画面

struct MonitorView: View {
    @EnvironmentObject private var store: MonitorStore
    @EnvironmentObject private var auth: AuthManager
    @State private var confirmSignOut = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TimelineView(.periodic(from: .now, by: 60)) { context in
                        HeartRateCard(name: "自分",
                                      bpm: store.latestBPM, status: store.status,
                                      date: store.latestDate, source: store.latestSource,
                                      isLive: store.isWatchLive, now: context.date)
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }

                if let uid = auth.user?.uid {
                    Section {
                        NavigationLink {
                            HeartRateHistoryView(ownerId: uid, name: "自分")
                        } label: {
                            Label("心拍の履歴とグラフ", systemImage: "chart.xyaxis.line")
                        }
                        .cardRow()
                    }
                }

                if !store.healthAuthorizationRequested {
                    Section {
                        Button {
                            Task { await store.requestHealthAuthorization() }
                        } label: {
                            Label("ヘルスケアへのアクセスを許可", systemImage: "heart.text.square")
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                    } footer: {
                        Text("Apple Watch が計測した心拍数をヘルスケアから読み取って送信します。")
                    }
                }

                if let error = store.errorMessage {
                    Section {
                        NoticeBanner(kind: .error, text: error)
                            .listRowInsets(EdgeInsets())
                            .listRowBackground(Color.clear)
                    }
                }

                sharingSection

                Section("アカウント") {
                    HStack(spacing: 12) {
                        Image(systemName: "person.crop.circle.fill")
                            .font(.title2)
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("ログイン中").font(.caption).foregroundStyle(.secondary)
                            Text(auth.displayName).lineLimit(1)
                        }
                    }
                    .cardRow()
                    Button("ログアウト", role: .destructive) { confirmSignOut = true }
                        .cardRow()
                }

                Section {
                    EmptyView()
                } footer: {
                    Text("家族の招待・心拍の閲覧は「家族」タブ（または Web ダッシュボード）から行えます。本アプリは医療機器ではありません。体調に異変を感じたら医療機関に相談してください。")
                }
            }
            .listStyle(.insetGrouped)
            .themedListBackground()
            .navigationTitle("HealthShare")
            .refreshable { store.syncNow() }
            .confirmationDialog("ログアウトしますか？", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("ログアウト", role: .destructive) { store.signOut() }
            } message: {
                Text("ログアウトすると心拍の自動共有が止まります。")
            }
        }
    }

    private var sharingSection: some View {
        Section {
            Toggle(isOn: $store.isSharingEnabled) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("心拍数を自動で共有")
                    Text(store.isSharingEnabled ? "家族が見られる状態です" : "共有を停止しています")
                        .font(.caption)
                        .foregroundStyle(store.isSharingEnabled ? Theme.okText : Theme.warnText)
                }
            }
            .tint(Theme.accent)
            .cardRow()

            HStack(spacing: 0) {
                StatTile(label: "送信した件数", value: "\(store.uploadedCount)", unit: "件")
                Divider().padding(.vertical, 4)
                StatTile(label: "最終送信",
                         value: store.lastUploadDate.map { $0.formatted(date: .omitted, time: .shortened) } ?? "--",
                         unit: nil)
            }
            .cardRow()

            Button {
                store.syncNow()
            } label: {
                Label("今すぐ同期", systemImage: "arrow.triangle.2.circlepath")
            }
            .disabled(!store.isSharingEnabled || !store.healthAuthorizationRequested)
            .cardRow()
        } header: {
            Text("共有")
        } footer: {
            Text("Apple Watch の心拍はヘルスケア経由で数分おきに届きます。リアルタイムで見せたいときは Apple Watch の HealthShare で「ライブ計測」を開始してください。")
        }
    }
}

/// 小さな数値表示（Web の統計カードに相当）
struct StatTile: View {
    let label: String
    let value: String
    let unit: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(value)
                    .font(.system(.title3, design: .rounded).weight(.semibold))
                    .monospacedDigit()
                if let unit {
                    Text(unit).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// 現在の心拍カード（Web の now-card と同じ構成）
struct HeartRateCard: View {
    let name: String
    let bpm: Int?
    let status: HeartRateStatus?
    let date: Date?
    let source: String?
    let isLive: Bool
    let now: Date

    private var isStale: Bool {
        guard let date else { return false }
        return now.timeIntervalSince(date) > 30 * 60
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(name)
                    .font(.headline)
                if isLive {
                    LivePill()
                }
                Spacer()
                StatusBadge(status: status, stale: isStale)
            }

            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "heart.fill")
                    .font(.system(size: 34))
                    .foregroundStyle(Theme.heart)
                    .symbolEffectPulse(isLive)
                    .accessibilityHidden(true)
                Text(bpm.map(String.init) ?? "--")
                    .font(.system(size: 72, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                    .contentTransition(.numericText())
                Text("bpm")
                    .font(.title3)
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(bpm.map { "心拍数 \($0) bpm" } ?? "心拍数のデータなし")

            Text(caption)
                .font(.footnote)
                .foregroundStyle(.secondary)

            if isStale {
                NoticeBanner(kind: .warning,
                             text: "30分以上データが届いていません。Apple Watch の装着とヘルスケアの許可を確認してください。")
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusLarge, style: .continuous))
        .overlay(alignment: .leading) {
            // 状態を左端の色帯でも示す（Web の now-card と同じ）
            if let status, !isStale {
                UnevenAccentBar(color: status.color)
            }
        }
        .overlay(
            RoundedRectangle(cornerRadius: Theme.radiusLarge, style: .continuous)
                .strokeBorder(Theme.border)
        )
        .animation(.default, value: bpm)
    }

    private var caption: String {
        guard let date else { return "まだデータがありません" }
        let time = "最終更新 \(RelativeTime.string(from: date, now: now))（\(date.formatted(date: .omitted, time: .shortened))）"
        return [time, source].compactMap { $0 }.joined(separator: " · ")
    }
}

/// カード左端の細い色帯
private struct UnevenAccentBar: View {
    let color: Color

    var body: some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(color)
            .frame(width: 4)
            .padding(.vertical, 18)
            .accessibilityHidden(true)
    }
}

/// 「ライブ」表示
struct LivePill: View {
    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(Theme.heart).frame(width: 6, height: 6)
            Text("ライブ")
        }
        .font(.caption2.weight(.semibold))
        .foregroundStyle(Theme.heart)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(Theme.heart.opacity(0.14), in: Capsule())
        .accessibilityLabel("Apple Watch でライブ計測中")
    }
}

private extension View {
    /// iOS 17 以降ならハートを脈打たせる
    @ViewBuilder
    func symbolEffectPulse(_ active: Bool) -> some View {
        if #available(iOS 17.0, *) {
            self.symbolEffect(.pulse, isActive: active)
        } else {
            self
        }
    }
}
