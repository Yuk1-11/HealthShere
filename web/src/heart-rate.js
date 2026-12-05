// ============================================
// 心拍データの判定・集計ロジック（Firebase に依存しない純粋関数）
// iOS アプリ側の HeartRateStatus.swift と閾値を揃えること
// ============================================

export const HEART_RATE_THRESHOLDS = {
  CRITICAL_LOW: 40,   // これ以下は危険（重度の徐脈）
  LOW: 50,            // これ以下は注意（徐脈）
  HIGH: 100,          // これ以上は注意（頻脈）
  CRITICAL_HIGH: 150  // これ以上は危険（重度の頻脈）
};

/** 最終受信からこの時間が経つと「データが途絶えている」と警告する */
export const STALE_AFTER_MS = 30 * 60 * 1000;

export const TIME_RANGES = {
  "1h": { hours: 1, label: "直近1時間" },
  "6h": { hours: 6, label: "直近6時間" },
  "24h": { hours: 24, label: "直近24時間" },
  "7d": { hours: 24 * 7, label: "直近7日間" }
};

/** 心拍数から状態を判定する */
export function getHeartRateStatus(bpm, t = HEART_RATE_THRESHOLDS) {
  if (typeof bpm !== "number" || Number.isNaN(bpm)) {
    return { key: "unknown", label: "不明", class: "unknown" };
  }
  if (bpm <= t.CRITICAL_LOW || bpm >= t.CRITICAL_HIGH) {
    return { key: "danger", label: "危険", class: "danger" };
  }
  if (bpm <= t.LOW || bpm >= t.HIGH) {
    return { key: "warning", label: "注意", class: "warning" };
  }
  return { key: "normal", label: "正常", class: "normal" };
}

/** Firestore Timestamp / Date / 文字列 / 数値 を Date に揃える */
export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Firestore のドキュメントを {id, bpm, at, source} に正規化し、時刻昇順に並べる */
export function normalizeReadings(docs) {
  return docs
    .map((d) => ({
      id: d.id,
      bpm: Number(d.heartRate),
      at: toDate(d.timestamp),
      source: d.source || "unknown"
    }))
    .filter((r) => r.at && Number.isFinite(r.bpm))
    .sort((a, b) => a.at - b.at);
}

/** 期間でフィルタ（readings は昇順） */
export function filterByRange(readings, rangeKey, now = new Date()) {
  const range = TIME_RANGES[rangeKey];
  if (!range) return readings;
  const cutoff = now.getTime() - range.hours * 60 * 60 * 1000;
  return readings.filter((r) => r.at.getTime() >= cutoff);
}

/** 平均・最大・最小・件数 */
export function computeStats(readings) {
  if (readings.length === 0) {
    return { avg: null, max: null, min: null, count: 0 };
  }
  const values = readings.map((r) => r.bpm);
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    avg: Math.round(sum / values.length),
    max: Math.max(...values),
    min: Math.min(...values),
    count: values.length
  };
}

/** 最終受信から時間が経ちすぎていないか */
export function isStale(latest, now = new Date(), staleAfterMs = STALE_AFTER_MS) {
  if (!latest?.at) return true;
  return now.getTime() - latest.at.getTime() > staleAfterMs;
}

/**
 * 新しく危険/注意の値が届いたかを判定する。
 * 同じ読み取りで何度も通知しないよう、最後に通知した読み取り ID を渡す。
 */
export function shouldAlert(latest, lastAlertedId) {
  if (!latest) return null;
  const status = getHeartRateStatus(latest.bpm);
  if (status.key !== "danger" && status.key !== "warning") return null;
  if (latest.id === lastAlertedId) return null;
  return status;
}

/** CSV 文字列を作る（Excel で文字化けしないよう BOM 付き） */
export function toCsv(readings) {
  const header = "日時,心拍数(bpm),状態,取得元";
  const rows = readings.map((r) => {
    const status = getHeartRateStatus(r.bpm);
    return [r.at.toISOString(), r.bpm, status.label, r.source].join(",");
  });
  return "﻿" + [header, ...rows].join("\n") + "\n";
}

/** 招待コード（紛らわしい文字を除いた 8 文字） */
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function generateInviteCode(length = 8, rand = cryptoRandom) {
  const bytes = rand(length);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return code;
}

export function normalizeInviteCode(input) {
  return String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidInviteCode(code) {
  return new RegExp(`^[${INVITE_ALPHABET}]{8}$`).test(code);
}

function cryptoRandom(n) {
  const arr = new Uint8Array(n);
  globalThis.crypto.getRandomValues(arr);
  return arr;
}

/** 共有ドキュメントの ID（閲覧者_所有者）。ルール側と同じ規則 */
export function sharingDocId(viewerId, ownerId) {
  return `${viewerId}_${ownerId}`;
}

// ============================================
// 1時間バケット（Firestore の無料枠に収めるため、1時間分の心拍を1ドキュメントにまとめる）
// heartRateBuckets/{uid}_{yyyyMMddHH(UTC)} = { userId, hourStart, readings: [{t, bpm, src}], updatedAt }
// iOS 側の HeartRateUploader.swift と同じ形式
// ============================================

export const BUCKET_COLLECTION = "heartRateBuckets";
/** 1バケットに入れられる最大件数（ルールでも同じ上限を確認） */
export const BUCKET_MAX_READINGS = 720;
/** これより古いデータは削除する */
export const RETENTION_DAYS = 90;

/** UTC の時刻を yyyyMMddHH にする */
export function hourKey(date) {
  return date.toISOString().slice(0, 13).replace(/[-T]/g, "");
}

/** その時刻を含む1時間の開始（UTC） */
export function hourStart(date) {
  const d = new Date(date.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

export function bucketId(userId, date) {
  return `${userId}_${hourKey(date)}`;
}

/** バケットに入れる1件（arrayUnion で重複しないよう、同じ計測は同じ値になる） */
export function toBucketReading(bpm, date, source) {
  return { t: date.getTime(), bpm: Math.round(bpm), src: source };
}

/** 読み取りを1時間ごとにまとめる: Map<bucketId, {hourStart, readings[]}> */
export function groupIntoBuckets(userId, readings) {
  const buckets = new Map();
  for (const r of readings) {
    const id = bucketId(userId, r.at);
    if (!buckets.has(id)) buckets.set(id, { hourStart: hourStart(r.at), readings: [] });
    buckets.get(id).readings.push(toBucketReading(r.bpm, r.at, r.source));
  }
  return buckets;
}

/** バケットのドキュメント群を、normalizeReadings と同じ形の昇順配列にする */
export function bucketsToReadings(docs) {
  const out = [];
  for (const d of docs) {
    for (const r of d.readings || []) {
      const t = Number(r?.t);
      const bpm = Number(r?.bpm);
      if (!Number.isFinite(t) || !Number.isFinite(bpm)) continue;
      out.push({ id: `${d.id}-${t}`, bpm, at: new Date(t), source: r.src || "unknown" });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
