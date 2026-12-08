// ============================================
// データの掃除（Cloud Functions を使わずにブラウザから行う）
//
// Firebase の無料プラン（Spark）では Cloud Functions が使えないため、
// 退会時のデータ削除と、古い心拍データの削除はクライアントが自分の分だけ行う。
// ルール上、heartRates / invites / sharing は本人が削除できる。
// ============================================

import { db } from "./firebase.js";
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  writeBatch,
  doc,
  deleteDoc,
  Timestamp
} from "firebase/firestore";
import { retentionCutoff, RETENTION_DAYS, shouldRunDaily } from "./heart-rate.js";

/** 1 回のバッチで消す件数（Firestore の上限は 500） */
const BATCH_SIZE = 400;

/** クエリに一致するドキュメントを、なくなるまで（または maxBatches 回まで）消す */
async function deleteMatching(q, maxBatches = Infinity) {
  let deleted = 0;
  for (let i = 0; i < maxBatches; i++) {
    const snap = await getDocs(query(q, limit(BATCH_SIZE)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < BATCH_SIZE) break;
  }
  return deleted;
}

/**
 * 退会前に、自分に関するデータをすべて削除する。
 * 認証情報（deleteUser）を消す前に呼ぶこと（消した後はルールで拒否される）。
 */
export async function deleteAllMyData(uid) {
  const heartRates = collection(db, "heartRates");
  const invites = collection(db, "invites");
  const sharing = collection(db, "sharing");

  await deleteMatching(query(sharing, where("ownerId", "==", uid)));
  await deleteMatching(query(sharing, where("viewerId", "==", uid)));
  await deleteMatching(query(invites, where("ownerId", "==", uid)));
  const count = await deleteMatching(query(heartRates, where("userId", "==", uid)));
  await deleteDoc(doc(db, "users", uid)).catch(() => {});
  return count;
}

/** RETENTION_DAYS 日より古い自分の心拍データを削除する */
export async function purgeOldReadings(uid, now = new Date()) {
  const cutoff = Timestamp.fromDate(retentionCutoff(now));
  const q = query(
    collection(db, "heartRates"),
    where("userId", "==", uid),
    where("timestamp", "<", cutoff),
    orderBy("timestamp", "desc") // 既存の複合インデックス（userId ASC, timestamp DESC）を使う
  );
  // 1 回あたり最大 5 バッチ（2,000 件）にして、無料枠の削除回数を使い過ぎないようにする
  return deleteMatching(q, 5);
}

/** 1 日 1 回だけ古いデータを削除する（ブラウザごとに最終実行日時を覚える） */
export async function purgeOldReadingsDaily(uid) {
  const key = `healthshare.lastPurge.${uid}`;
  let last = null;
  try {
    last = Number(localStorage.getItem(key)) || null;
  } catch {
    // ストレージが使えない環境ではそのまま実行する
  }
  if (!shouldRunDaily(last)) return 0;
  const deleted = await purgeOldReadings(uid);
  try {
    localStorage.setItem(key, String(Date.now()));
  } catch {
    // 無視
  }
  if (deleted > 0) console.info(`${RETENTION_DAYS}日より古い心拍データを ${deleted} 件削除しました`);
  return deleted;
}
