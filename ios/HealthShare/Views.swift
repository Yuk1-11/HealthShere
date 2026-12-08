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
        .animation(.default, value: auth.user?.uid)
    }
}

// MARK: - 設定ファイルが無いとき

struct SetupMissingView: View {
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 48))
                .foregroundStyle(.orange)
            Text("Firebase の設定がありません")
                .font(.title2.bold())
            Text("Firebase コンソールから GoogleService-Info.plist をダウンロードし、ios/HealthShare/ に置いてから再ビルドしてください。")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .padding(32)
    }
}

// MARK: - ログイン

struct LoginView: View {
    @EnvironmentObject private var auth: AuthManager
    @State private var email = ""
    @State private var password = ""
    @State private var isLoading = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 8) {
                        Text("❤️").font(.system(size: 56))
                        Text("HealthShare").font(.largeTitle.bold())
                        Text("Apple Watch の心拍を家族と共有します")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                }

                Section("アカウント") {
                    TextField("メールアドレス", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("パスワード", text: $password)
                        .textContentType(.password)
                }

                if let errorMessage {
                    Section { Text(errorMessage).foregroundStyle(.red) }
                }

                Section {
                    Button {
                        Task { await signIn() }
                    } label: {
                        HStack {
                            Spacer()
                            if isLoading { ProgressView() } else { Text("ログイン").bold() }
                            Spacer()
                        }
                    }
                    .disabled(email.isEmpty || password.isEmpty || isLoading)
                } footer: {
                    Text("アカウントの作成は Web 版（ダッシュボード）から行えます。")
                }
            }
        }
    }

    private func signIn() async {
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

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HeartRateCard(bpm: store.latestBPM, status: store.status,
                                  date: store.latestDate, source: store.latestSource,
                                  isLive: store.isWatchLive)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }

                if !store.healthAuthorizationRequested {
                    Section {
                        Button {
                            Task { await store.requestHealthAuthorization() }
                        } label: {
                            Label("ヘルスケアへのアクセスを許可", systemImage: "heart.text.square")
                        }
                    } footer: {
                        Text("Apple Watch が計測した心拍数をヘルスケアから読み取って送信します。")
                    }
                }

                Section {
                    Toggle("心拍数を自動で共有", isOn: $store.isSharingEnabled)
                    LabeledContent("送信した件数", value: "\(store.uploadedCount)")
                    LabeledContent("最終送信") {
                        Text(store.lastUploadDate.map { $0.formatted(date: .omitted, time: .standard) } ?? "--")
                    }
                    Button("今すぐ同期") { store.syncNow() }
                        .disabled(!store.isSharingEnabled || !store.healthAuthorizationRequested)
                } header: {
                    Text("送信")
                } footer: {
                    Text("Apple Watch の心拍はヘルスケア経由で数分おきに届きます。リアルタイムで見せたいときは Apple Watch の HealthShare アプリで「ライブ計測」を開始してください。")
                }

                if let error = store.errorMessage {
                    Section("エラー") {
                        Text(error).foregroundStyle(.red)
                    }
                }

                Section("アカウント") {
                    LabeledContent("ログイン中", value: auth.displayName)
                    Button("ログアウト", role: .destructive) { store.signOut() }
                }

                Section {
                    Text("家族の招待・心拍の閲覧は「家族」タブ（または Web ダッシュボード）から行えます。本アプリは医療機器ではありません。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("HealthShare")
            .refreshable { store.syncNow() }
        }
    }
}

struct HeartRateCard: View {
    let bpm: Int?
    let status: HeartRateStatus?
    let date: Date?
    let source: String?
    let isLive: Bool

    var body: some View {
        VStack(spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "heart.fill")
                    .foregroundStyle(.red)
                    .symbolEffectPulse(isLive)
                Text(bpm.map(String.init) ?? "--")
                    .font(.system(size: 64, weight: .bold, design: .rounded))
                    .monospacedDigit()
                Text("bpm").foregroundStyle(.secondary)
            }
            if let status {
                Text(status.label)
                    .font(.headline)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 4)
                    .background(status.color.opacity(0.15), in: Capsule())
                    .foregroundStyle(status.color)
            }
            Text(caption)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .background(.background, in: RoundedRectangle(cornerRadius: 20))
    }

    private var caption: String {
        guard let date else { return "まだデータがありません" }
        let time = date.formatted(date: .abbreviated, time: .shortened)
        return [source, time].compactMap { $0 }.joined(separator: " · ")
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
