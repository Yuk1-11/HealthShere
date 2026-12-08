// Firestore セキュリティルールのテスト
// 実行: npm run test:rules （Firebase Emulator を起動して実行します）
import { readFileSync } from "node:fs";
import { describe, it, beforeAll, afterAll, beforeEach } from "vitest";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs,
  Timestamp, serverTimestamp, orderBy, writeBatch
} from "firebase/firestore";

let env;
const HOUR = 3600 * 1000;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-healthshare",
    firestore: { rules: readFileSync("firestore.rules", "utf8") }
  });
});
afterAll(() => env?.cleanup());
beforeEach(() => env.clearFirestore());

const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const reading = (userId, bpm = 72, extra = {}) => ({
  userId, heartRate: bpm, timestamp: Timestamp.now(), source: "healthkit", ...extra
});
const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));

describe("heartRates", () => {
  it("本人は作成でき、他人の userId では作成できない", async () => {
    await assertSucceeds(setDoc(doc(as("alice"), "heartRates/r1"), reading("alice")));
    await assertFails(setDoc(doc(as("alice"), "heartRates/r2"), reading("bob")));
    await assertFails(setDoc(doc(anon(), "heartRates/r3"), reading("alice")));
  });

  it("不正な値は拒否する", async () => {
    const db = as("alice");
    await assertFails(setDoc(doc(db, "heartRates/a"), reading("alice", 500)));
    await assertFails(setDoc(doc(db, "heartRates/b"), reading("alice", "72")));
    await assertFails(setDoc(doc(db, "heartRates/c"), reading("alice", 72, { source: "hacker" })));
    await assertFails(setDoc(doc(db, "heartRates/d"), reading("alice", 72, { extra: 1 })));
    await assertFails(setDoc(doc(db, "heartRates/e"),
      reading("alice", 72, { timestamp: Timestamp.fromMillis(Date.now() + HOUR) })));
  });

  it("更新はできず、削除は本人のみ", async () => {
    await seed((db) => setDoc(doc(db, "heartRates/r1"), reading("alice")));
    await assertFails(updateDoc(doc(as("alice"), "heartRates/r1"), { heartRate: 80 }));
    await assertFails(deleteDoc(doc(as("bob"), "heartRates/r1")));
    await assertSucceeds(deleteDoc(doc(as("alice"), "heartRates/r1")));
  });

  it("共有されていない人は読めず、共有されると読める（クエリも）", async () => {
    await seed((db) => setDoc(doc(db, "heartRates/r1"), reading("alice")));
    const q = (db) => query(collection(db, "heartRates"), where("userId", "==", "alice"));

    await assertSucceeds(getDocs(q(as("alice"))));
    await assertFails(getDoc(doc(as("bob"), "heartRates/r1")));
    await assertFails(getDocs(q(as("bob"))));

    await seed((db) => setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" }));
    await assertSucceeds(getDoc(doc(as("bob"), "heartRates/r1")));
    await assertSucceeds(getDocs(q(as("bob"))));
    await assertFails(getDocs(q(as("carol"))));
  });
});

describe("invites / sharing", () => {
  const invite = (ownerId, ttl = 24 * HOUR) => ({
    ownerId, ownerName: "Alice", createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + ttl)
  });
  const share = (viewerId, ownerId, inviteCode = "AB3D5F7H") => ({
    ownerId, ownerName: "Alice", viewerId, viewerName: "Bob", inviteCode, createdAt: serverTimestamp()
  });

  it("招待コードは本人名義・正しい形式・25時間以内の期限でのみ作成できる", async () => {
    const db = as("alice");
    await assertSucceeds(setDoc(doc(db, "invites/AB3D5F7H"), invite("alice")));
    await assertFails(setDoc(doc(db, "invites/AB3D5F7J"), invite("bob")));
    await assertFails(setDoc(doc(db, "invites/abc"), invite("alice")));
    await assertFails(setDoc(doc(db, "invites/AB3D5F7K"), invite("alice", 48 * HOUR)));
  });

  it("コードを知っていれば 1 件取得できるが、他人の一覧は取れない", async () => {
    await seed((db) => setDoc(doc(db, "invites/AB3D5F7H"), invite("alice")));
    await assertSucceeds(getDoc(doc(as("bob"), "invites/AB3D5F7H")));
    await assertSucceeds(getDocs(query(collection(as("alice"), "invites"), where("ownerId", "==", "alice"))));
    await assertFails(getDocs(query(collection(as("bob"), "invites"), where("ownerId", "==", "alice"))));
    await assertFails(getDocs(collection(as("bob"), "invites")));
  });

  it("有効な招待コードがあれば共有を作れる", async () => {
    await seed((db) => setDoc(doc(db, "invites/AB3D5F7H"), invite("alice")));
    await assertSucceeds(setDoc(doc(as("bob"), "sharing/bob_alice"), share("bob", "alice")));
  });

  it("コードなし・期限切れ・ID 偽装・他人名義では共有を作れない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "invites/AB3D5F7H"), invite("alice"));
      await setDoc(doc(db, "invites/EXP1RED2"), { ...invite("alice"), expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
      await setDoc(doc(db, "invites/CAR0LXXX"), invite("carol"));
    });
    await assertFails(setDoc(doc(as("bob"), "sharing/bob_alice"), share("bob", "alice", "NOTFOUND")));
    await assertFails(setDoc(doc(as("bob"), "sharing/bob_alice"), share("bob", "alice", "EXP1RED2")));
    await assertFails(setDoc(doc(as("bob"), "sharing/bob_alice"), share("bob", "alice", "CAR0LXXX")));
    await assertFails(setDoc(doc(as("bob"), "sharing/x_alice"), share("bob", "alice")));
    await assertFails(setDoc(doc(as("bob"), "sharing/carol_alice"), share("carol", "alice")));
    await assertFails(setDoc(doc(as("alice"), "sharing/alice_alice"), share("alice", "alice")));
  });

  it("共有は当事者だけが見られ、どちらからでも解除できる", async () => {
    await seed((db) => setDoc(doc(db, "sharing/bob_alice"), share("bob", "alice")));
    await assertSucceeds(getDocs(query(collection(as("bob"), "sharing"), where("viewerId", "==", "bob"))));
    await assertSucceeds(getDocs(query(collection(as("alice"), "sharing"), where("ownerId", "==", "alice"))));
    await assertFails(getDoc(doc(as("carol"), "sharing/bob_alice")));
    await assertFails(updateDoc(doc(as("bob"), "sharing/bob_alice"), { ownerId: "carol" }));
    await assertSucceeds(deleteDoc(doc(as("alice"), "sharing/bob_alice")));
  });
});

describe("users / その他", () => {
  it("プロフィールは本人のみ", async () => {
    await assertSucceeds(setDoc(doc(as("alice"), "users/alice"), { name: "Alice", email: "a@example.com" }));
    await assertFails(getDoc(doc(as("bob"), "users/alice")));
    await assertFails(setDoc(doc(as("alice"), "users/alice"), { name: "x".repeat(51) }));
    await assertFails(setDoc(doc(as("alice"), "users/alice"), { role: "admin" }, { merge: true }));
  });

  it("管理用コレクションには書けない", async () => {
    await assertFails(setDoc(doc(as("alice"), "rate_limits/x"), { a: 1 }));
    await assertFails(setDoc(doc(as("alice"), "security/alice"), { a: 1 }));
  });
});

describe("データの掃除（Cloud Functions なしで本人が行う）", () => {
  it("本人は古い心拍をクエリして一括削除できる", async () => {
    const old = Timestamp.fromMillis(Date.now() - 100 * 24 * HOUR);
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/old1"), reading("alice", 70, { timestamp: old }));
      await setDoc(doc(db, "heartRates/new1"), reading("alice"));
    });
    const db = as("alice");
    const cutoff = Timestamp.fromMillis(Date.now() - 90 * 24 * HOUR);
    const snap = await assertSucceeds(getDocs(query(collection(db, "heartRates"),
      where("userId", "==", "alice"), where("timestamp", "<", cutoff), orderBy("timestamp", "desc"))));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(doc(db, "heartRates/new1")));
  });

  it("退会時に自分の招待・共有（両方向）を一覧して削除できる", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "invites/ABCDEFGH"), { ownerId: "alice", ownerName: "A", expiresAt: Timestamp.fromMillis(Date.now() + HOUR) });
      await setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" });
      await setDoc(doc(db, "sharing/alice_carol"), { ownerId: "carol", viewerId: "alice" });
    });
    const db = as("alice");
    for (const q of [
      query(collection(db, "invites"), where("ownerId", "==", "alice")),
      query(collection(db, "sharing"), where("ownerId", "==", "alice")),
      query(collection(db, "sharing"), where("viewerId", "==", "alice"))
    ]) {
      const snap = await assertSucceeds(getDocs(q));
      for (const d of snap.docs) await assertSucceeds(deleteDoc(d.ref));
    }
  });
});
