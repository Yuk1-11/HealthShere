import { describe, it, expect } from "vitest";
import {
  getHeartRateStatus,
  normalizeReadings,
  filterByRange,
  computeStats,
  isStale,
  shouldAlert,
  toCsv,
  generateInviteCode,
  normalizeInviteCode,
  isValidInviteCode,
  sharingDocId
} from "../web/src/heart-rate.js";

const at = (iso) => new Date(iso);

describe("getHeartRateStatus", () => {
  it.each([
    [39, "danger"], [40, "danger"], [45, "warning"], [50, "warning"],
    [51, "normal"], [72, "normal"], [99, "normal"], [100, "warning"],
    [149, "warning"], [150, "danger"], [180, "danger"]
  ])("%i bpm → %s", (bpm, key) => {
    expect(getHeartRateStatus(bpm).key).toBe(key);
  });

  it("数値でなければ unknown", () => {
    expect(getHeartRateStatus(undefined).key).toBe("unknown");
    expect(getHeartRateStatus(NaN).key).toBe("unknown");
  });
});

describe("normalizeReadings", () => {
  it("Firestore Timestamp / Date / 文字列を扱い、昇順に並べ、壊れたデータを捨てる", () => {
    const ts = { toDate: () => at("2026-01-01T10:00:00Z") };
    const out = normalizeReadings([
      { id: "c", heartRate: 80, timestamp: "2026-01-01T12:00:00Z" },
      { id: "a", heartRate: 70, timestamp: ts, source: "healthkit" },
      { id: "b", heartRate: 75, timestamp: at("2026-01-01T11:00:00Z") },
      { id: "x", heartRate: "abc", timestamp: ts },
      { id: "y", heartRate: 60 }
    ]);
    expect(out.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(out[0].source).toBe("healthkit");
    expect(out[1].source).toBe("unknown");
  });
});

describe("filterByRange / computeStats", () => {
  const now = at("2026-01-02T00:00:00Z");
  const readings = normalizeReadings([
    { id: "old", heartRate: 200, timestamp: "2026-01-01T20:00:00Z" },
    { id: "a", heartRate: 60, timestamp: "2026-01-01T23:30:00Z" },
    { id: "b", heartRate: 90, timestamp: "2026-01-01T23:50:00Z" }
  ]);

  it("1時間以内だけを残す", () => {
    expect(filterByRange(readings, "1h", now).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("未知の範囲キーなら全件", () => {
    expect(filterByRange(readings, "zzz", now)).toHaveLength(3);
  });

  it("統計を計算する", () => {
    expect(computeStats(filterByRange(readings, "1h", now))).toEqual({ avg: 75, max: 90, min: 60, count: 2 });
    expect(computeStats([])).toEqual({ avg: null, max: null, min: null, count: 0 });
  });
});

describe("isStale", () => {
  const now = at("2026-01-02T00:00:00Z");
  it("30分を超えたら途絶扱い", () => {
    expect(isStale({ at: at("2026-01-01T23:45:00Z") }, now)).toBe(false);
    expect(isStale({ at: at("2026-01-01T23:29:00Z") }, now)).toBe(true);
    expect(isStale(undefined, now)).toBe(true);
  });
});

describe("shouldAlert", () => {
  it("異常値の新しい読み取りだけ通知する", () => {
    expect(shouldAlert({ id: "1", bpm: 72 }, null)).toBeNull();
    expect(shouldAlert({ id: "2", bpm: 160 }, null).key).toBe("danger");
    expect(shouldAlert({ id: "2", bpm: 160 }, "2")).toBeNull();
    expect(shouldAlert({ id: "3", bpm: 45 }, "2").key).toBe("warning");
    expect(shouldAlert(undefined, null)).toBeNull();
  });
});

describe("toCsv", () => {
  it("BOM とヘッダー付きの CSV を作る", () => {
    const csv = toCsv([{ at: at("2026-01-01T00:00:00Z"), bpm: 155, source: "healthkit" }]);
    expect(csv.startsWith("﻿日時,心拍数(bpm),状態,取得元\n")).toBe(true);
    expect(csv).toContain("2026-01-01T00:00:00.000Z,155,危険,healthkit");
  });
});

describe("招待コード", () => {
  it("8文字で紛らわしい文字を含まない", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateInviteCode();
      expect(isValidInviteCode(code)).toBe(true);
      expect(code).not.toMatch(/[01IO]/);
    }
  });

  it("入力を正規化する", () => {
    expect(normalizeInviteCode(" ab3d-5f7h ")).toBe("AB3D5F7H");
    expect(isValidInviteCode("AB3D5F7H")).toBe(true);
    expect(isValidInviteCode("AB3D5F7")).toBe(false);
    expect(isValidInviteCode("AB0D5F7H")).toBe(false);
  });

  it("共有ドキュメント ID はルールと同じ形式", () => {
    expect(sharingDocId("viewer", "owner")).toBe("viewer_owner");
  });
});

import {
  hourKey, hourStart, bucketId, groupIntoBuckets, bucketsToReadings, toBucketReading
} from "../web/src/heart-rate.js";

describe("1時間バケット", () => {
  const d = new Date("2026-12-05T10:42:13.500Z");

  it("UTC の時でキーを作る", () => {
    expect(hourKey(d)).toBe("2026120510");
    expect(hourStart(d).toISOString()).toBe("2026-12-05T10:00:00.000Z");
    expect(bucketId("uid1", d)).toBe("uid1_2026120510");
  });

  it("読み取りを時間ごとにまとめる", () => {
    const buckets = groupIntoBuckets("u", [
      { at: new Date("2026-12-05T10:01:00Z"), bpm: 70.4, source: "healthkit" },
      { at: new Date("2026-12-05T10:59:59Z"), bpm: 72, source: "healthkit" },
      { at: new Date("2026-12-05T11:00:00Z"), bpm: 80, source: "apple_watch_live" }
    ]);
    expect([...buckets.keys()]).toEqual(["u_2026120510", "u_2026120511"]);
    expect(buckets.get("u_2026120510").readings).toEqual([
      { t: Date.parse("2026-12-05T10:01:00Z"), bpm: 70, src: "healthkit" },
      { t: Date.parse("2026-12-05T10:59:59Z"), bpm: 72, src: "healthkit" }
    ]);
  });

  it("同じ計測は同じ値になる（arrayUnion で重複しない）", () => {
    expect(toBucketReading(70, d, "healthkit")).toEqual(toBucketReading(70, new Date(d), "healthkit"));
  });

  it("バケットを平らな昇順の読み取りに戻し、壊れた要素は捨てる", () => {
    const out = bucketsToReadings([
      { id: "u_2026120511", readings: [{ t: 3000, bpm: 90, src: "apple_watch_live" }] },
      { id: "u_2026120510", readings: [{ t: 2000, bpm: 80 }, { t: 1000, bpm: 70, src: "healthkit" }, { bpm: 1 }, null] },
      { id: "empty" }
    ]);
    expect(out.map((r) => r.bpm)).toEqual([70, 80, 90]);
    expect(out[0]).toMatchObject({ id: "u_2026120510-1000", source: "healthkit" });
    expect(out[1].source).toBe("unknown");
  });
});
