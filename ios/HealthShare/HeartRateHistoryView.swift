import SwiftUI
import Charts

/// 心拍の履歴（Web ダッシュボードのグラフ・統計に相当）。自分と見守っている家族で共通。
struct HeartRateHistoryView: View {
    let ownerId: String
    /// 「自分」または家族の表示名
    let name: String

    @StateObject private var store = HistoryStore()
    @AppStorage("healthshare.historyRange") private var rangeRaw = HistoryRange.day1.rawValue

    private var range: HistoryRange { HistoryRange(rawValue: rangeRaw) ?? .day1 }
    private var title: String { name == "自分" ? "自分の心拍" : "\(name)さんの心拍" }

    var body: some View {
        // 開いたままでも期間の外に出た点が消えるよう、1 分ごとに描き直す
        TimelineView(.periodic(from: .now, by: 60)) { context in
            content(now: context.date)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { store.start(ownerId: ownerId, range: range) }
        .onChange(of: rangeRaw) { _ in store.start(ownerId: ownerId, range: range) }
        .onDisappear { store.stop() }
    }

    private func content(now: Date) -> some View {
        let visible = HeartRateHistory.filter(store.points, range: range, now: now)
        let stats = HeartRateStats(visible)
        let abnormal = Array(visible.filter { $0.status.isAbnormal }.suffix(30).reversed())

        return List {
            Section {
                Picker("表示する期間", selection: $rangeRaw) {
                    ForEach(HistoryRange.allCases) { range in
                        Text(range.label).tag(range.rawValue)
                    }
                }
                .pickerStyle(.segmented)
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }

            if let error = store.errorMessage {
                Section {
                    NoticeBanner(kind: .error, text: error)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }

            Section {
                HistoryChart(points: visible, isLoading: store.isLoading)
                    .frame(height: 240)
                    .padding(.vertical, 8)
                    .cardRow()
            } footer: {
                Text("点線は注意の目安（\(HeartRateThresholds.low)・\(HeartRateThresholds.high) bpm）です。色の付いた点は「注意」「危険」の記録です。")
            }

            Section("統計（\(range.label)）") {
                HStack(spacing: 0) {
                    StatTile(label: "平均", value: stats.average.map(String.init) ?? "--", unit: "bpm")
                    Divider().padding(.vertical, 4)
                    StatTile(label: "最高", value: stats.max.map(String.init) ?? "--", unit: "bpm")
                    Divider().padding(.vertical, 4)
                    StatTile(label: "最低", value: stats.min.map(String.init) ?? "--", unit: "bpm")
                }
                .cardRow()
                HStack(spacing: 0) {
                    StatTile(label: "記録数", value: "\(stats.count)", unit: "件")
                    Divider().padding(.vertical, 4)
                    StatTile(label: "注意・危険", value: "\(stats.abnormalCount)", unit: "件")
                }
                .cardRow()
            }

            if !abnormal.isEmpty {
                Section {
                    ForEach(abnormal) { point in
                        AbnormalRow(point: point)
                            .cardRow()
                    }
                } header: {
                    Text("注意・危険の記録")
                } footer: {
                    if stats.abnormalCount > abnormal.count {
                        Text("新しい順に \(abnormal.count) 件を表示しています。")
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .themedListBackground()
        .refreshable {
            // 購読し直して最新の状態を取り直す
            store.stop()
            store.start(ownerId: ownerId, range: range)
        }
    }
}

/// 折れ線グラフ
private struct HistoryChart: View {
    let points: [HeartRatePoint]
    let isLoading: Bool

    var body: some View {
        if points.isEmpty {
            VStack(spacing: 8) {
                if isLoading {
                    ProgressView()
                    Text("読み込み中…")
                } else {
                    Image(systemName: "waveform.path.ecg")
                        .font(.title)
                        .accessibilityHidden(true)
                    Text("この期間のデータはありません")
                }
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            let drawn = HeartRateHistory.downsample(points)
            Chart {
                RuleMark(y: .value("注意（高）", HeartRateThresholds.high))
                    .foregroundStyle(Theme.warn.opacity(0.7))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                RuleMark(y: .value("注意（低）", HeartRateThresholds.low))
                    .foregroundStyle(Theme.warn.opacity(0.7))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))

                ForEach(drawn) { point in
                    LineMark(
                        x: .value("時刻", point.date),
                        y: .value("心拍数", point.bpm)
                    )
                    .foregroundStyle(Theme.heart)
                    .interpolationMethod(.monotone)
                }

                ForEach(drawn.filter { $0.status.isAbnormal }) { point in
                    PointMark(
                        x: .value("時刻", point.date),
                        y: .value("心拍数", point.bpm)
                    )
                    .foregroundStyle(point.status.color)
                    .symbolSize(30)
                }
            }
            .chartYScale(domain: HeartRateHistory.yDomain(for: points))
            .chartYAxisLabel("bpm")
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(accessibilitySummary)
        }
    }

    private var accessibilitySummary: String {
        let stats = HeartRateStats(points)
        guard let avg = stats.average, let max = stats.max, let min = stats.min else { return "データなし" }
        return "心拍数のグラフ。\(stats.count)件、平均\(avg)、最高\(max)、最低\(min) bpm"
    }
}

/// 注意・危険の 1 行
private struct AbnormalRow: View {
    let point: HeartRatePoint

    var body: some View {
        HStack(spacing: 12) {
            StatusBadge(status: point.status)
            Text(point.date.formatted(date: .abbreviated, time: .shortened))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            Spacer()
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text("\(point.bpm)")
                    .font(.system(.title3, design: .rounded).weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(point.status.textColor)
                Text("bpm").font(.caption).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
