import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { assessHeartRate, decideNotification, alertMessage } from "../web/src/alert-policy.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/alert-policy-cases.json", import.meta.url), "utf8"));
const NOW = new Date("2026-12-15T12:00:00Z");
const MIN = 60 * 1000;

describe("異常心拍の判定（iOS と共通のケース）", () => {
  for (const c of cases.assess) {
    it(c.name, () => {
      const readings = c.readings.map((r) => ({ ...r, at: new Date(NOW - r.minutesAgo * MIN) }));
      const result = assessHeartRate(readings, NOW);
      for (const [key, value] of Object.entries(c.expect)) {
        expect(result[key], key).toBe(value);
      }
    });
  }
});

describe("通知するかの判断（iOS と共通のケース）", () => {
  for (const c of cases.decide) {
    it(c.name, () => {
      const state = c.state && {
        level: c.state.level, readingId: c.state.readingId,
        notifiedAt: NOW.getTime() - c.state.minutesSinceNotified * MIN
      };
      const result = decideNotification(c.assessment, state, NOW.getTime());
      expect(result.notify).toBe(c.expect.notify);
      if (c.expect.kind) expect(result.kind).toBe(c.expect.kind);
      if (c.expect.stateLevel) expect(result.state?.level).toBe(c.expect.stateLevel);
    });
  }
});

describe("通知の文言", () => {
  const at = new Date(NOW);
  it("続いている異常", () => {
    const m = alertMessage("alert", { level: "warning", ongoing: true, direction: "high", bpm: 112, at, minutes: 12 }, "母");
    expect(m.title).toBe("HealthShare 注意");
    expect(m.body).toContain("母の心拍数が 112 bpm と高い状態です");
    expect(m.body).toContain("12分以上続いています");
  });
  it("収まった危険", () => {
    const m = alertMessage("alert", { level: "danger", ongoing: false, direction: "low", bpm: 36, at }, "父");
    expect(m.body).toContain("36 bpm まで低い状態になりました");
    expect(m.body).toContain("現在は落ち着いています");
  });
  it("回復", () => {
    expect(alertMessage("recovered", { level: "normal" }, "母").body).toBe("母の心拍数は正常に戻りました");
  });
});
