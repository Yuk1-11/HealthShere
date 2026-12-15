// iOS / watchOS の共通ロジックのテスト（macOS 上で swiftc でビルドして実行する）
//   swiftc -o /tmp/hs-tests ios/Shared/HeartRateStatus.swift ios/Shared/HeartRateAlertPolicy.swift \
//     ios/Shared/HeartRateSampling.swift tests/swift/main.swift && /tmp/hs-tests tests/fixtures/alert-policy-cases.json
// npm run test:swift でも実行できる。
import Foundation

var failures = 0
var passes = 0
func check(_ ok: Bool, _ name: String, _ detail: @autoclosure () -> String = "") {
    if ok { passes += 1 } else { failures += 1; print("✗ \(name) \(detail())") }
}

let path = CommandLine.arguments.dropFirst().first ?? "tests/fixtures/alert-policy-cases.json"
let data = try Data(contentsOf: URL(fileURLWithPath: path))
let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]
let now = ISO8601DateFormatter().date(from: "2026-12-15T12:00:00Z")!

// MARK: 判定（Web と共通のケース）
for c in json["assess"] as! [[String: Any]] {
    let name = c["name"] as! String
    let readings = (c["readings"] as! [[String: Any]]).map { r in
        HeartRateAlertPolicy.Reading(
            id: r["id"] as! String, bpm: r["bpm"] as! Int,
            date: now.addingTimeInterval(-Double(r["minutesAgo"] as! Int) * 60),
            motion: r["motion"] as? String)
    }
    let a = HeartRateAlertPolicy.assess(readings, now: now)
    for (key, value) in c["expect"] as! [String: Any] {
        let actual: Any? = switch key {
        case "level": a.level.rawValue
        case "ongoing": a.ongoing
        case "readingId": a.readingId
        case "bpm": a.bpm
        case "direction": a.direction?.rawValue
        case "minutes": a.minutes
        case "suppressed": a.suppressed
        default: "未対応のキー"
        }
        // JSON の true / false は NSNumber になるので、真偽値は Bool どうしで比べる
        let ok = key == "ongoing" ? (actual as? Bool) == (value as? Bool) : "\(actual ?? "nil")" == "\(value)"
        check(ok, "判定: \(name)", "\(key): 期待 \(value) / 実際 \(actual ?? "nil")")
    }
}

// MARK: 通知するか（Web と共通のケース）
for c in json["decide"] as! [[String: Any]] {
    let name = c["name"] as! String
    let aj = c["assessment"] as! [String: Any]
    let a = HeartRateAlertPolicy.Assessment(
        level: HeartRateAlertPolicy.Level(rawValue: aj["level"] as! String)!,
        ongoing: aj["ongoing"] as! Bool, readingId: aj["readingId"] as? String)
    let state = (c["state"] as? [String: Any]).map { s in
        HeartRateAlertPolicy.NotificationState(
            level: HeartRateAlertPolicy.Level(rawValue: s["level"] as! String)!,
            readingId: s["readingId"] as? String,
            notifiedAt: now.addingTimeInterval(-Double(s["minutesSinceNotified"] as! Int) * 60))
    }
    let d = HeartRateAlertPolicy.decide(a, state: state, now: now)
    let e = c["expect"] as! [String: Any]
    check(d.notify == (e["notify"] as! Bool), "通知: \(name)", "notify: 期待 \(e["notify"]!) / 実際 \(d.notify)")
    if let kind = e["kind"] as? String { check(d.kind?.rawValue == kind, "通知: \(name)", "kind: \(d.kind?.rawValue ?? "nil")") }
    if let level = e["stateLevel"] as? String { check(d.state?.level.rawValue == level, "通知: \(name)", "state: \(d.state?.level.rawValue ?? "nil")") }
}

// MARK: 送る心拍の選び方（iOS のみ）
do {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000) // 分の区切り
    func s(_ sec: Double, _ bpm: Int) -> HeartRateSampling.Sample { .init(bpm: bpm, date: t0.addingTimeInterval(sec)) }
    // 判定の時刻を固定する（実際の日付が進んでも結果が変わらないように）
    let base = t0.addingTimeInterval(2 * 3600)
    func sel(_ x: [HeartRateSampling.Sample], after last: HeartRateSampling.Sample? = nil) -> [HeartRateSampling.Sample] {
        HeartRateSampling.select(x, after: last, now: base)
    }

    // 運動中のように 5 秒おきに 1 時間（720 件）届いても、正常なら 5 分に 1 件（12 件）
    let workout = (0..<720).map { s(Double($0) * 5, 80) }
    check(sel(workout).count == 12, "間引き: 正常は 5 分に 1 件", "\(sel(workout).count)")

    // 異常が 1 時間続いたら 1 分に 1 件（60 件）
    let high = (0..<720).map { s(Double($0) * 5, 125) }
    check(sel(high).count == 60, "間引き: 異常は 1 分に 1 件", "\(sel(high).count)")

    // 同じ分の中では一番異常な値を残す
    let minute = [s(1, 72), s(20, 158), s(40, 110)]
    check(sel(minute).map(\.bpm) == [158], "間引き: 分の中で一番異常な値")

    // 異常から正常に戻った最初の値は、5 分以内でも残す
    let recover = [s(0, 72), s(60, 130), s(120, 75)]
    check(sel(recover).map(\.bpm) == [72, 130, 75], "間引き: 回復した値は残す")

    // 前回送った値から 5 分以内の正常値は送らない
    let after = [s(120, 70), s(400, 71)]
    check(sel(after, after: s(0, 72)).map(\.bpm) == [71], "間引き: 前回送った値を基準にする")

    // 2 日より古い心拍は送らない（ルールで拒否されるため）
    let now = t0.addingTimeInterval(3 * 24 * 3600)
    let old = [s(0, 72), s(2 * 24 * 3600, 80)]
    check(HeartRateSampling.select(old, now: now).map(\.bpm) == [80], "間引き: 2 日より古い値は送らない")

    // ドキュメント ID はルールと同じ規則
    check(HeartRateSampling.documentId(userId: "u1", date: t0.addingTimeInterval(59.9)) == "u1_30000000", "ID: 分の通し番号")
}

print("Swift のテスト: \(passes) 件成功 / \(failures) 件失敗")
exit(failures == 0 ? 0 : 1)
