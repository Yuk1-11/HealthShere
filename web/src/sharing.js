// ============================================
// 家族共有（招待コード方式）
//
// 1. 心拍を見せたい人（所有者）が招待コードを発行 → invites/{code}
// 2. 見守る人（閲覧者）がコードを入力 → sharing/{viewerId_ownerId} を作成し、
//    同じバッチで招待コードを削除する（使い捨て）
//    （ルールで「コードが存在し、期限内で、所有者・名前が一致し、削除される」ことを検証）
// 発行・参加は rateLimits/{uid}/actions/{invite|join} を同じバッチで更新し、
// 短時間の連続実行はルールで拒否される。
// 3. 閲覧者は heartRates のうち ownerId のデータを読めるようになる
// どちらの側からでも sharing ドキュメントを削除すれば共有は解除される。
// ============================================

import { db } from "./firebase.js";
import {
  collection,
  doc,
  getDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  Timestamp
} from "firebase/firestore";
import {
  generateInviteCode,
  normalizeInviteCode,
  isValidInviteCode,
  sharingDocId
} from "./heart-rate.js";

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/** ルールで決めた連続実行の間隔（秒）。firestore.rules の cooldownSeconds と同じ値 */
export const COOLDOWN_SECONDS = { invite: 10, join: 5 };

/** 操作の実行時刻を記録する（ルールが同じバッチでの更新を要求する） */
function touchRateLimit(batch, uid, action) {
  batch.set(doc(db, "rateLimits", uid, "actions", action), { at: serverTimestamp() });
}

/** ルールに拒否されたときの分かりやすいエラー */
function friendlyError(err, fallback) {
  if (err?.code === "permission-denied") return new Error(fallback);
  if (err?.code === "unavailable") return new Error("通信できませんでした。接続を確認してもう一度お試しください");
  return err;
}

/** 招待コードを発行する（24 時間有効・1 回だけ使える） */
export async function createInvite(user) {
  const code = generateInviteCode();
  const batch = writeBatch(db);
  batch.set(doc(db, "invites", code), {
    ownerId: user.uid,
    ownerName: user.displayName || user.email || "",
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + INVITE_TTL_MS)
  });
  touchRateLimit(batch, user.uid, "invite");
  try {
    await batch.commit();
  } catch (err) {
    throw friendlyError(err, `続けて発行できません。${COOLDOWN_SECONDS.invite}秒ほど待ってからお試しください`);
  }
  return { code, expiresAt: new Date(Date.now() + INVITE_TTL_MS) };
}

export async function deleteInvite(code) {
  await deleteDoc(doc(db, "invites", code));
}

/** 自分が発行した有効な招待コードを購読する */
export function watchMyInvites(user, callback, onError) {
  const q = query(collection(db, "invites"), where("ownerId", "==", user.uid));
  return onSnapshot(q, (snap) => {
    const now = Date.now();
    const invites = snap.docs
      .map((d) => ({ code: d.id, ...d.data() }))
      .filter((i) => i.expiresAt?.toMillis?.() > now);
    callback(invites);
  }, onError);
}

/** 招待コードを使って相手の心拍を見られるようにする */
export async function acceptInvite(user, rawCode) {
  const code = normalizeInviteCode(rawCode);
  if (!isValidInviteCode(code)) {
    throw new Error("招待コードは8文字の英数字です");
  }
  const inviteSnap = await getDoc(doc(db, "invites", code));
  if (!inviteSnap.exists()) {
    throw new Error("招待コードが見つかりません（使用済みか、取り消された可能性があります）");
  }
  const invite = inviteSnap.data();
  if (invite.ownerId === user.uid) {
    throw new Error("自分の招待コードは使えません");
  }
  if (invite.expiresAt.toMillis() < Date.now()) {
    throw new Error("招待コードの有効期限が切れています");
  }
  const shareRef = doc(db, "sharing", sharingDocId(user.uid, invite.ownerId));
  const existing = await getDoc(shareRef).catch(() => null);
  if (existing?.exists()) {
    throw new Error(`${invite.ownerName || "この人"}さんはすでに見守っています`);
  }
  const batch = writeBatch(db);
  batch.set(shareRef, {
    ownerId: invite.ownerId,
    ownerName: invite.ownerName ?? "",
    viewerId: user.uid,
    viewerName: user.displayName || user.email || "",
    inviteCode: code,
    createdAt: serverTimestamp()
  });
  batch.delete(doc(db, "invites", code)); // 使い捨て
  touchRateLimit(batch, user.uid, "join");
  try {
    await batch.commit();
  } catch (err) {
    throw friendlyError(err, `参加できませんでした。招待コードが使用済みか、続けて操作しています（${COOLDOWN_SECONDS.join}秒ほど待ってからお試しください）`);
  }
  return { ownerId: invite.ownerId, ownerName: invite.ownerName };
}

/** 自分が見守っている人の一覧 */
export function watchPeopleIWatch(user, callback, onError) {
  const q = query(collection(db, "sharing"), where("viewerId", "==", user.uid));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, onError);
}

/** 自分の心拍を見ている人の一覧 */
export function watchMyViewers(user, callback, onError) {
  const q = query(collection(db, "sharing"), where("ownerId", "==", user.uid));
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, onError);
}

export async function removeSharing(sharingId) {
  await deleteDoc(doc(db, "sharing", sharingId));
}
