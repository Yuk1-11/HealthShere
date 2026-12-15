// ============================================
// 異常心拍の判定と通知の判断（Firebase に依存しない純粋関数）
//
// iOS の ios/Shared/HeartRateAlertPolicy.swift と同じ規則。
// 両方とも tests/fixtures/alert-policy-cases.json の同じケースでテストしている。
// 規則を変えたら、両方のコードとケースを一緒に更新すること。
//
// 1 回の計測値の「状態」（正常 / 注意 / 危険）は heart-rate.js の getHeartRateStatus。
// ここでは「家族に知らせるべきか」を、直近の記録の流れから判断する。
//   - 危険: 直近の値が危険ならすぐ知らせる（見逃すより誤報のほうがよい）
//   - 注意: 異常が 10 分以上、または 3 回以上続いたときだけ知らせる（一瞬の跳ねでは鳴らさない）
//   - 計測エラーとみられる値（25 未満・230 超）は使わない
//   - 正常な値に挟まれた 1 回だけの危険値は誤計測とみなす。2 回以上続いた危険は、今が正常でも知らせる
//   - ヘルスケアが「運動中」と記録した高い心拍は、注意としては知らせない（危険は知らせる）
// ============================================

import { HEART_RATE_THRESHOLDS as T } from "./heart-rate.js";

export const ALERT_POLICY = {
  plausibleMin: 25,
  plausibleMax: 230,
  windowMs: 30 * 60 * 1000,     // これより古い記録は判定に使わない
  futureToleranceMs: 5 * 60 * 1000,
  sustainMs: 10 * 60 * 1000,    // 注意はこの時間以上続いたら知らせる
  sustainCount: 3,              // …または、この回数以上続いたら
  repeatMs: 30 * 60 * 1000      // 同じ状態が続くときに再通知する間隔
};

const RANK = { unknown: -1, normal: 0, warning: 1, danger: 2 };

function classify(bpm) {
  if (bpm <= T.CRITICAL_LOW) return { level: "danger", direction: "low" };
  if (bpm >= T.CRITICAL_HIGH) return { level: "danger", direction: "high" };
  if (bpm <= T.LOW) return { level: "warning", direction: "low" };
  if (bpm >= T.HIGH) return { level: "warning", direction: "high" };
  return { level: "normal", direction: null };
}

/** 一番異常度が高い（正常範囲から遠い）記録。同じなら新しいほう */
function mostSevere(run) {
  const distance = (r) => (r.bpm <= T.LOW ? T.LOW - r.bpm : r.bpm >= T.HIGH ? r.bpm - T.HIGH : 0);
  return run.reduce((best, r) => (distance(r) >= distance(best) ? r : best));
}

/**
 * 直近の記録から、知らせるべき状態かを判断する。
 * @param {{id:string,bpm:number,at:Date,motion?:string}[]} readings 順不同でよい
 * @returns {{level:"unknown"|"normal"|"warning"|"danger", ongoing:boolean, direction?:string,
 *            bpm?:number, at?:Date, readingId?:string, minutes?:number, suppressed?:string}}
 */
export function assessHeartRate(readings, now = new Date(), p = ALERT_POLICY) {
  const t = now.getTime();
  const recent = (readings || [])
    .filter((r) => r?.at && Number.isFinite(r.bpm))
    .filter((r) => r.bpm >= p.plausibleMin && r.bpm <= p.plausibleMax)
    .filter((r) => r.at.getTime() >= t - p.windowMs && r.at.getTime() <= t + p.futureToleranceMs)
    .map((r) => ({ ...r, ...classify(r.bpm) }))
    .sort((a, b) => a.at - b.at);

  if (recent.length === 0) return { level: "unknown", ongoing: false };

  const latest = recent[recent.length - 1];

  // 1. 今も続いている異常（最新の値を含み、同じ向きの異常が連続している範囲）
  if (latest.level !== "normal") {
    const run = [];
    for (let i = recent.length - 1; i >= 0; i--) {
      const r = recent[i];
      if (r.level === "normal" || r.direction !== latest.direction) break;
      run.unshift(r);
    }
    const minutes = Math.round((latest.at - run[0].at) / 60000);
    const pick = mostSevere(run);
    const base = { ongoing: true, direction: latest.direction, bpm: pick.bpm, at: latest.at, readingId: latest.id, minutes };

    if (run.some((r) => r.level === "danger")) return { level: "danger", ...base };

    const sustained = latest.at - run[0].at >= p.sustainMs || run.length >= p.sustainCount;
    if (sustained) {
      if (latest.direction === "high" && run.every((r) => r.motion === "active")) {
        return { level: "normal", ongoing: true, readingId: latest.id, suppressed: "active" };
      }
      return { level: "warning", ...base };
    }
    // 始まったばかりの注意は、続くかどうか様子を見る
  }

  // 2. もう収まったが、2 回以上続いた危険（まとめて届いた記録の途中にあった場合など）
  for (let i = recent.length - 1; i >= 1; i--) {
    const a = recent[i - 1];
    const b = recent[i];
    if (a.level === "danger" && b.level === "danger" && a.direction === b.direction) {
      let start = i - 1;
      while (start > 0 && recent[start - 1].level === "danger" && recent[start - 1].direction === b.direction) start--;
      const run = recent.slice(start, i + 1);
      const pick = mostSevere(run);
      return {
        level: "danger", ongoing: false, direction: b.direction, bpm: pick.bpm, at: b.at,
        readingId: b.id, minutes: Math.round((b.at - run[0].at) / 60000)
      };
    }
  }

  return { level: "normal", ongoing: latest.level === "normal", readingId: latest.id };
}

/**
 * 判定結果と前回の通知状態から、通知するかを決める。
 * @param state 前回の状態 {level, readingId, notifiedAt(ms)} または null
 * @returns {{notify:false, state} | {notify:true, kind:"alert"|"reminder"|"recovered", state}}
 */
export function decideNotification(assessment, state, now = Date.now(), p = ALERT_POLICY) {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const a = assessment;
  const s = state || null;
  const lastRank = s ? RANK[s.level] ?? 0 : 0;

  if (a.level === "warning" || a.level === "danger") {
    if (s && a.readingId === s.readingId) return { notify: false, state: s };
    const nextState = { level: a.ongoing ? a.level : "normal", readingId: a.readingId, notifiedAt: nowMs };
    if (RANK[a.level] > lastRank) return { notify: true, kind: "alert", state: nextState };
    if (a.ongoing && lastRank >= 1 && nowMs - s.notifiedAt >= p.repeatMs) {
      return { notify: true, kind: "reminder", state: nextState };
    }
    return { notify: false, state: s };
  }

  if (a.level === "normal" && lastRank >= 1) {
    return { notify: true, kind: "recovered", state: { ...s, level: "normal" } };
  }
  return { notify: false, state: s };
}

/** 通知・バナーの文言 */
export function alertMessage(kind, assessment, who) {
  const a = assessment;
  const time = a.at ? a.at.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) : "";
  if (kind === "recovered") {
    return { title: "HealthShare 正常", body: `${who}の心拍数は正常に戻りました` };
  }
  const label = a.level === "danger" ? "危険" : "注意";
  const dir = a.direction === "low" ? "低い" : "高い";
  if (!a.ongoing) {
    return {
      title: `HealthShare ${label}`,
      body: `${who}の心拍数が ${time} ごろ ${a.bpm} bpm まで${dir}状態になりました（現在は落ち着いています）`
    };
  }
  const lasting = a.minutes >= 1 ? `${a.minutes}分以上続いています` : "直近の計測";
  const prefix = kind === "reminder" ? "続いています: " : "";
  return {
    title: `HealthShare ${label}`,
    body: `${prefix}${who}の心拍数が ${a.bpm} bpm と${dir}状態です（${lasting}・${time}）`
  };
}
