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
  Timestamp, serverTimestamp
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
const HOUR_START = Timestamp.fromMillis(Math.floor(Date.now() / HOUR) * HOUR);
const KEY = new Date(HOUR_START.toMillis()).toISOString().slice(0, 13).replace(/[-T]/g, "");
const r = (bpm = 72, t = Date.now()) => ({ t, bpm, src: "healthkit" });
const bucket = (userId, readings = [r()], extra = {}) => ({
  userId, hourStart: HOUR_START, readings, updatedAt: serverTimestamp(), ...extra
});
const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));

describe("heartRateBuckets", () => {
  const path = (uid) => `heartRateBuckets/${uid}_${KEY}`;

  it("本人は自分の ID 形式のバケットを作成できる", async () => {
    await assertSucceeds(setDoc(doc(as("alice"), path("alice")), bucket("alice")));
    await assertFails(setDoc(doc(as("alice"), path("bob")), bucket("bob")));
    await assertFails(setDoc(doc(as("alice"), path("bob")), bucket("alice")));
    await assertFails(setDoc(doc(as("alice"), "heartRateBuckets/alice_today"), bucket("alice")));
    await assertFails(setDoc(doc(anon(), path("alice")), bucket("alice")));
  });

  it("不正な形は拒否する", async () => {
    const db = as("alice");
    await assertFails(setDoc(doc(db, path("alice")), bucket("alice", "not-a-list")));
    await assertFails(setDoc(doc(db, path("alice")), bucket("alice", Array.from({ length: 721 }, (_, i) => r(70, i)))));
    await assertFails(setDoc(doc(db, path("alice")), bucket("alice", [r()], { extra: 1 })));
    await assertFails(setDoc(doc(db, path("alice")),
      bucket("alice", [r()], { hourStart: Timestamp.fromMillis(Date.now() + 3 * HOUR) })));
  });

  it("追記はできるが、件数を減らす・時刻を変える・他人の更新はできない", async () => {
    await seed((db) => setDoc(doc(db, path("alice")), bucket("alice", [r(70, 1), r(71, 2)])));
    await assertSucceeds(updateDoc(doc(as("alice"), path("alice")), { readings: [r(70, 1), r(71, 2), r(72, 3)] }));
    await assertFails(updateDoc(doc(as("alice"), path("alice")), { readings: [r(70, 1)] }));
    await assertFails(updateDoc(doc(as("alice"), path("alice")), { hourStart: Timestamp.fromMillis(0) }));
    await assertFails(updateDoc(doc(as("bob"), path("alice")), { readings: [] }));
  });

  it("削除は本人のみ", async () => {
    await seed((db) => setDoc(doc(db, path("alice")), bucket("alice")));
    await assertFails(deleteDoc(doc(as("bob"), path("alice"))));
    await assertSucceeds(deleteDoc(doc(as("alice"), path("alice"))));
  });

  it("共有されていない人は読めず、共有されると読める（クエリも）", async () => {
    await seed((db) => setDoc(doc(db, path("alice")), bucket("alice")));
    const q = (db) => query(collection(db, "heartRateBuckets"), where("userId", "==", "alice"));

    await assertSucceeds(getDocs(q(as("alice"))));
    await assertFails(getDoc(doc(as("bob"), path("alice"))));
    await assertFails(getDocs(q(as("bob"))));

    await seed((db) => setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" }));
    await assertSucceeds(getDoc(doc(as("bob"), path("alice"))));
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
