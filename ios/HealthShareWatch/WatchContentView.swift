import SwiftUI

struct WatchContentView: View {
    @EnvironmentObject private var workout: WorkoutManager
    @EnvironmentObject private var connection: WatchSessionManager

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("HealthShare")
        }
    }

    private var content: some View {
        ScrollView {
            VStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Image(systemName: "heart.fill").foregroundStyle(.red)
                    Text(workout.heartRate.map(String.init) ?? "--")
                        .font(.system(size: 44, weight: .bold, design: .rounded))
                        .monospacedDigit()
                    Text("bpm").font(.footnote).foregroundStyle(.secondary)
                }

                if let status = workout.status {
                    Text(status.label)
                        .font(.headline)
                        .foregroundStyle(status.color)
                }

                Button {
                    Task {
                        if workout.isRunning { workout.stop() } else { await workout.start() }
                    }
                } label: {
                    Label(workout.isRunning ? "停止" : "ライブ計測",
                          systemImage: workout.isRunning ? "stop.fill" : "play.fill")
                }
                .tint(workout.isRunning ? .red : .green)

                Text(phoneStatus)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)

                if let error = workout.errorMessage {
                    Text(error).font(.footnote).foregroundStyle(.red)
                }

                if workout.isRunning {
                    Text("計測中はバッテリーを多く消費します")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                if connection.phoneSignedIn {
                    FamilySection(members: connection.family, updatedAt: connection.familyUpdatedAt)
                        .padding(.top, 8)
                }
            }
            .padding(.horizontal)
        }
    }

    private var phoneStatus: String {
        if !connection.phoneSignedIn {
            return "iPhone の HealthShare でログインしてください"
        }
        let link = connection.isReachable ? "iPhone と接続中" : "iPhone に後で送信"
        return connection.phoneUserName.isEmpty ? link : "\(connection.phoneUserName) · \(link)"
    }
}

/// 見守っている家族の最新心拍（iPhone から applicationContext で届く）
struct FamilySection: View {
    let members: [FamilyMemberSnapshot]
    let updatedAt: Date?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("家族", systemImage: "person.2.fill")
                .font(.headline)

            if members.isEmpty {
                Text("見守っている家族はいません。iPhone の「家族」タブで招待コードを入力すると表示されます。")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            } else {
                // 経過時間の表示を 1 分ごとに更新する
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    VStack(spacing: 6) {
                        ForEach(members) { member in
                            FamilyRow(member: member, now: context.date)
                        }
                    }
                }
                if let updatedAt {
                    Text("iPhone から受信: \(updatedAt.formatted(date: .omitted, time: .shortened))")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct FamilyRow: View {
    let member: FamilyMemberSnapshot
    let now: Date

    var body: some View {
        HStack(alignment: .center, spacing: 6) {
            VStack(alignment: .leading, spacing: 2) {
                Text(member.name)
                    .font(.footnote)
                    .lineLimit(1)
                Text(detail)
                    .font(.caption2)
                    .foregroundStyle(member.isStale(now: now) ? .orange : .secondary)
            }
            Spacer(minLength: 4)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(member.bpm.map(String.init) ?? "--")
                    .font(.system(.title3, design: .rounded).bold())
                    .monospacedDigit()
                    .foregroundStyle(member.isStale(now: now) ? .secondary : (member.status?.color ?? .primary))
                Text("bpm").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(8)
        .background(.gray.opacity(0.2), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        guard let date = member.date else { return "データなし" }
        let minutes = Int(now.timeIntervalSince(date) / 60)
        let ago: String
        switch minutes {
        case ..<1: ago = "たった今"
        case ..<60: ago = "\(minutes)分前"
        case ..<(60 * 24): ago = "\(minutes / 60)時間前"
        default: ago = "\(minutes / (60 * 24))日前"
        }
        if member.isStale(now: now) { return "\(ago) · 途絶" }
        if let status = member.status, status.isAbnormal { return "\(ago) · \(status.label)" }
        return ago
    }
}
