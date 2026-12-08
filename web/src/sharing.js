// ============================================
// 家族共有（招待コード方式）
//
// 1. 心拍を見せたい人（所有者）が招待コードを発行 → invites/{code}
// 2. 見守る人（閲覧者）がコードを入力 → sharing/{viewerId_ownerId} を作成
//    （ルールで「コードが存在し、期限内で、所有者が一致する」ことを検証）
// 3. 閲覧者は heartRates のうち ownerId のデータを読めるようになる
// どちらの側からでも sharing ドキュメントを削除すれば共有は解除される。
// ============================================

import { db } from "./firebase.js";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  Timestamp
} from "firebase/firestore";
import {
  generateInviteCode,
  normalizeInviteCode,
  isValidInviteCode,
  sharingDocId
} from "./heart-rate.js";

export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/** 招待コードを発行する（24 時間有効） */
export async function createInvite(user) {
  const code = generateInviteCode();
  await setDoc(doc(db, "invites", code), {
    ownerId: user.uid,
    ownerName: user.displayName || user.email || "",
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + INVITE_TTL_MS)
  });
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
    throw new Error("招待コードが見つかりません");
  }
  const invite = inviteSnap.data();
  if (invite.ownerId === user.uid) {
    throw new Error("自分の招待コードは使えません");
  }
  if (invite.expiresAt.toMillis() < Date.now()) {
    throw new Error("招待コードの有効期限が切れています");
  }
  await setDoc(doc(db, "sharing", sharingDocId(user.uid, invite.ownerId)), {
    ownerId: invite.ownerId,
    ownerName: invite.ownerName || "",
    viewerId: user.uid,
    viewerName: user.displayName || user.email || "",
    inviteCode: code,
    createdAt: serverTimestamp()
  });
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
