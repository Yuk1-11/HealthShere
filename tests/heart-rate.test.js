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
  formatRelativeTime,
  retryDelayMs,
  isPermanentError,
  formatInviteCodeInput,
  sharingDocId,
  RETENTION_DAYS,
  retentionCutoff,
  shouldRunDaily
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

describe("データ保存期間", () => {
  it("90 日前より古いものが削除対象", () => {
    const now = new Date("2026-12-07T00:00:00Z");
    expect(RETENTION_DAYS).toBe(90);
    expect(retentionCutoff(now).toISOString()).toBe("2026-09-08T00:00:00.000Z");
  });

  it("削除は 1 日 1 回", () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    expect(shouldRunDaily(null, now)).toBe(true);
    expect(shouldRunDaily(now - 60 * 60 * 1000, now)).toBe(false);
    expect(shouldRunDaily(now - 25 * 60 * 60 * 1000, now)).toBe(true);
  });
});

describe("formatRelativeTime", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const ago = (ms) => new Date(now.getTime() - ms);
  it("経過時間に応じて表記を変える", () => {
    expect(formatRelativeTime(ago(10 * 1000), now)).toBe("たった今");
    expect(formatRelativeTime(ago(5 * 60 * 1000), now)).toBe("5分前");
    expect(formatRelativeTime(ago(3 * 3600 * 1000), now)).toBe("3時間前");
    expect(formatRelativeTime(ago(2 * 86400 * 1000), now)).toBe("2日前");
  });
  it("未来の時刻や値なしでも壊れない", () => {
    expect(formatRelativeTime(new Date(now.getTime() + 5000), now)).toBe("たった今");
    expect(formatRelativeTime(null, now)).toBe("--");
  });
});

describe("retryDelayMs", () => {
  const fixed = { jitter: () => 0.5 };
  it("指数的に増え、上限で止まる", () => {
    expect(retryDelayMs(0, fixed)).toBe(1000);
    expect(retryDelayMs(1, fixed)).toBe(2000);
    expect(retryDelayMs(3, fixed)).toBe(8000);
    expect(retryDelayMs(20, fixed)).toBe(60000);
  });
  it("ゆらぎは ±25% の範囲", () => {
    expect(retryDelayMs(2, { jitter: () => 0 })).toBe(3000);
    expect(retryDelayMs(2, { jitter: () => 1 })).toBe(5000);
  });
});

describe("isPermanentError", () => {
  it("権限エラーは再試行しない", () => {
    expect(isPermanentError({ code: "permission-denied" })).toBe(true);
    expect(isPermanentError({ code: "unauthenticated" })).toBe(true);
  });
  it("一時的なエラーは再試行する", () => {
    expect(isPermanentError({ code: "unavailable" })).toBe(false);
    expect(isPermanentError({ code: "failed-precondition" })).toBe(false);
    expect(isPermanentError(undefined)).toBe(false);
  });
});

describe("formatInviteCodeInput", () => {
  it("大文字にして 4 文字ごとにハイフンを入れる", () => {
    expect(formatInviteCodeInput("ab3d")).toBe("AB3D");
    expect(formatInviteCodeInput("ab3d5f7h")).toBe("AB3D-5F7H");
    expect(formatInviteCodeInput("AB3D-5F")).toBe("AB3D-5F");
  });
  it("使われない文字と 9 文字目以降は捨てる", () => {
    expect(formatInviteCodeInput("AB0D 1O7HXYZ")).toBe("ABD7-HXYZ");
    expect(formatInviteCodeInput("")).toBe("");
  });
});
