import SwiftUI

struct WatchContentView: View {
    @EnvironmentObject private var workout: WorkoutManager
    @EnvironmentObject private var connection: WatchSessionManager

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("HealthShare")
        }
        .tint(Theme.accent)
    }

    private var content: some View {
        ScrollView {
            VStack(spacing: 10) {
                nowCard

                Button {
                    Task {
                        if workout.isRunning { workout.stop() } else { await workout.start() }
                    }
                } label: {
                    Label(workout.isRunning ? "計測を停止" : "ライブ計測",
                          systemImage: workout.isRunning ? "stop.fill" : "waveform.path.ecg")
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: .infinity)
                }
                .tint(workout.isRunning ? Theme.danger : Theme.accent)

                if let error = workout.errorMessage {
                    WatchNotice(symbol: "exclamationmark.octagon.fill", text: error, color: Theme.danger)
                }

                connectionRow

                if connection.phoneSignedIn {
                    FamilySection(members: connection.family, updatedAt: connection.familyUpdatedAt)
                        .padding(.top, 6)
                }
            }
            .padding(.horizontal, 4)
        }
    }

    /// 現在の心拍（iPhone / Web の now-card と同じ構成）
    private var nowCard: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Image(systemName: "heart.fill")
                    .foregroundStyle(Theme.heart)
                    .symbolEffectPulse(workout.isRunning)
                    .accessibilityHidden(true)
                Text(workout.isRunning ? "ライブ" : "自分")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(workout.isRunning ? Theme.heart : .secondary)
                Spacer()
                if let status = workout.status {
                    WatchStatusBadge(status: status)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(workout.heartRate.map(String.init) ?? "--")
                    .font(.system(size: 46, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)
                    .lineLimit(1)
                Text("bpm").font(.footnote).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(workout.heartRate.map { "心拍数 \($0) bpm" } ?? "心拍数のデータなし")
            if workout.isRunning {
                Text("計測中はバッテリーを多く消費します")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous))
    }

    private var connectionRow: some View {
        HStack(alignment: .top, spacing: 6) {
            Circle()
                .fill(connectionColor)
                .frame(width: 7, height: 7)
                .padding(.top, 5)
                .accessibilityHidden(true)
            Text(phoneStatus)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var connectionColor: Color {
        if !connection.phoneSignedIn { return Theme.warn }
        return connection.isReachable ? Theme.ok : .secondary
    }

    private var phoneStatus: String {
        if !connection.phoneSignedIn {
            return "iPhone の HealthShare でログインしてください"
        }
        let link = connection.isReachable ? "iPhone と接続中" : "iPhone に後で送信"
        return connection.phoneUserName.isEmpty ? link : "\(connection.phoneUserName) · \(link)"
    }
}

/// Watch 用の小さな状態バッジ（色 + アイコン + 文字）
struct WatchStatusBadge: View {
    let status: HeartRateStatus
    var stale = false

    var body: some View {
        HStack(spacing: 2) {
            Image(systemName: stale ? "clock.badge.exclamationmark" : status.symbolName)
            Text(stale ? "途絶" : status.label)
        }
        .font(.caption2.weight(.semibold))
        .foregroundStyle(stale ? Theme.warnText : status.textColor)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background((stale ? Theme.warn : status.color).opacity(0.2), in: Capsule())
        .accessibilityLabel("状態: \(stale ? "途絶" : status.label)")
    }
}

struct WatchNotice: View {
    let symbol: String
    let text: String
    let color: Color

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: symbol).foregroundStyle(color)
            Text(text).font(.caption2)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(8)
        .background(color.opacity(0.18), in: RoundedRectangle(cornerRadius: Theme.radiusSmall, style: .continuous))
        .accessibilityElement(children: .combine)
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
                .foregroundStyle(Theme.accent)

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
        let stale = member.isStale(now: now)
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
                Text(member.name)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                Spacer(minLength: 4)
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(member.bpm.map(String.init) ?? "--")
                        .font(.system(.title3, design: .rounded).bold())
                        .monospacedDigit()
                        .foregroundStyle(bpmColor(stale: stale))
                    Text("bpm").font(.caption2).foregroundStyle(.secondary)
                }
            }
            HStack(spacing: 4) {
                if let status = member.status, member.bpm != nil {
                    WatchStatusBadge(status: status, stale: stale)
                }
                Text(member.date.map { RelativeTime.string(from: $0, now: now) } ?? "データなし")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(8)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radiusMedium, style: .continuous))
        .overlay(alignment: .leading) {
            if !stale, let status = member.status, status.isAbnormal {
                RoundedRectangle(cornerRadius: 2).fill(status.color)
                    .frame(width: 3).padding(.vertical, 10)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func bpmColor(stale: Bool) -> Color {
        if stale { return .secondary }
        guard let status = member.status, status.isAbnormal else { return .primary }
        return status.textColor
    }
}

private extension View {
    @ViewBuilder
    func symbolEffectPulse(_ active: Bool) -> some View {
        if #available(watchOS 10.0, *) {
            self.symbolEffect(.pulse, isActive: active)
        } else {
            self
        }
    }
}
