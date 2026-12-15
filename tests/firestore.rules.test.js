// Firestore セキュリティルールのテスト
// 実行: npm run test:rules （Firebase Emulator を起動して実行します）
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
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

// アプリと同じく、メール確認済みのアカウントとしてアクセスする
const as = (uid) => env.authenticatedContext(uid, { email_verified: true }).firestore();
// メール確認がまだのアカウント
const unverified = (uid) => env.authenticatedContext(uid, { email_verified: false }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const reading = (userId, bpm = 72, extra = {}) => ({
  userId, heartRate: bpm, timestamp: Timestamp.now(), source: "healthkit", ...extra
});
// 心拍のドキュメント ID（ユーザー ID_分の通し番号）。ルールと iOS アプリ・Web と同じ規則
const minuteId = (uid, ts) => `${uid}_${Math.floor(ts.toMillis() / 60000)}`;
// 正しい ID で心拍を書く（ID 以外の理由で拒否されることを確かめるため）
const writeReading = (db, data, idUid = data.userId) =>
  setDoc(doc(db, "heartRates", minuteId(idUid, data.timestamp)), data);
const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));

describe("heartRates", () => {
  it("本人は作成でき、他人の userId では作成できない", async () => {
    await assertSucceeds(writeReading(as("alice"), reading("alice")));
    await assertFails(writeReading(as("alice"), reading("bob")));
    await assertFails(writeReading(as("alice"), reading("bob"), "alice"));
    await assertFails(writeReading(anon(), reading("alice")));
  });

  it("不正な値は拒否する", async () => {
    const db = as("alice");
    await assertFails(writeReading(db, reading("alice", 500)));
    await assertFails(writeReading(db, reading("alice", "72")));
    await assertFails(writeReading(db, reading("alice", 72, { source: "hacker" })));
    await assertFails(writeReading(db, reading("alice", 72, { extra: 1 })));
    await assertFails(writeReading(db, reading("alice", 72, { deviceId: "x" })));
    await assertFails(writeReading(db, reading("alice", 72, { motionContext: "sleeping" })));
    await assertFails(writeReading(db,
      reading("alice", 72, { timestamp: Timestamp.fromMillis(Date.now() + HOUR) })));
    // 正しい値なら通る（上の拒否が ID 以外の理由であることの確認）
    await assertSucceeds(writeReading(db, reading("alice", 72, { motionContext: "active" })));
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

describe("heartRates の大量書き込み対策", () => {
  it("ドキュメント ID が「本人の UID_分の通し番号」でないと書けない", async () => {
    const db = as("alice");
    const data = reading("alice");
    await assertFails(setDoc(doc(db, "heartRates/random-id"), data));
    await assertFails(setDoc(doc(db, "heartRates", `alice_${Math.floor(data.timestamp.toMillis() / 60000) + 1}`), data));
    await assertFails(setDoc(doc(db, "heartRates", minuteId("bob", data.timestamp)), data));
    await assertSucceeds(setDoc(doc(db, "heartRates", minuteId("alice", data.timestamp)), data));
  });

  it("同じ分には 1 件しか書けない（上書きも不可）", async () => {
    const db = as("alice");
    const base = Math.floor(Date.now() / 60000) * 60000;
    const first = reading("alice", 72, { timestamp: Timestamp.fromMillis(base + 5_000) });
    const second = reading("alice", 150, { timestamp: Timestamp.fromMillis(base + 40_000) });
    await assertSucceeds(writeReading(db, first));
    await assertFails(writeReading(db, second));
    // 次の分なら書ける
    await assertSucceeds(writeReading(db, reading("alice", 80, { timestamp: Timestamp.fromMillis(base + 65_000) })));
  });

  it("8 日より前の時刻では書けない（過去の分を使って大量に書くのを防ぐ）", async () => {
    const db = as("alice");
    await assertSucceeds(writeReading(db, reading("alice", 72, { timestamp: Timestamp.fromMillis(Date.now() - 7 * 24 * HOUR) })));
    await assertFails(writeReading(db, reading("alice", 72, { timestamp: Timestamp.fromMillis(Date.now() - 9 * 24 * HOUR) })));
  });

  it("1 回のバッチでまとめて書いても、同じ分は 1 件にしかならない", async () => {
    const db = as("alice");
    const base = Math.floor(Date.now() / 60000) * 60000;
    const id = `alice_${base / 60000}`;
    const b = writeBatch(db);
    b.set(doc(db, "heartRates", id), reading("alice", 72, { timestamp: Timestamp.fromMillis(base + 1000) }));
    b.set(doc(db, "heartRates", id), reading("alice", 160, { timestamp: Timestamp.fromMillis(base + 2000) }));
    await assertSucceeds(b.commit());
    const snap = await getDocs(query(collection(db, "heartRates"), where("userId", "==", "alice")));
    expect(snap.size).toBe(1);
  });
});

describe("invites / sharing", () => {
  const invite = (ownerId, ttl = 24 * HOUR, extra = {}) => ({
    ownerId, ownerName: "Alice", createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + ttl), ...extra
  });
  const share = (viewerId, ownerId, inviteCode = "AB3D5F7H", extra = {}) => ({
    ownerId, ownerName: "Alice", viewerId, viewerName: "Bob", inviteCode, createdAt: serverTimestamp(), ...extra
  });
  const rate = (db, uid, action) => doc(db, `rateLimits/${uid}/actions/${action}`);

  /** アプリと同じ手順：招待コード + 実行時刻の記録を 1 バッチで書く */
  const createInviteBatch = (db, uid, code, data = invite(uid)) => {
    const b = writeBatch(db);
    b.set(doc(db, `invites/${code}`), data);
    b.set(rate(db, uid, "invite"), { at: serverTimestamp() });
    return b.commit();
  };

  /** アプリと同じ手順：共有を作り、招待コードを消し、実行時刻を記録する */
  const joinBatch = (db, viewerId, ownerId, code = "AB3D5F7H", { data, deleteInvite = true, touch = true, shareId } = {}) => {
    const b = writeBatch(db);
    b.set(doc(db, `sharing/${shareId ?? `${viewerId}_${ownerId}`}`), data ?? share(viewerId, ownerId, code));
    if (deleteInvite) b.delete(doc(db, `invites/${code}`));
    if (touch) b.set(rate(db, viewerId, "join"), { at: serverTimestamp() });
    return b.commit();
  };

  const seedInvite = (code = "AB3D5F7H", data = invite("alice")) =>
    seed((db) => setDoc(doc(db, `invites/${code}`), data));

  it("招待コードは本人名義・正しい形式・25時間以内の期限でのみ作成できる", async () => {
    const db = as("alice");
    await assertSucceeds(createInviteBatch(db, "alice", "AB3D5F7H"));
    await env.clearFirestore();
    await assertFails(createInviteBatch(db, "alice", "AB3D5F7J", invite("bob")));
    await assertFails(createInviteBatch(db, "alice", "abc"));
    await assertFails(createInviteBatch(db, "alice", "AB3D5F7K", invite("alice", 48 * HOUR)));
    await assertFails(createInviteBatch(db, "alice", "AB3D5F7L", invite("alice", 24 * HOUR, { extra: 1 })));
    await assertFails(createInviteBatch(db, "alice", "AB3D5F7M",
      invite("alice", 24 * HOUR, { createdAt: Timestamp.fromMillis(Date.now() - HOUR) })));
  });

  it("実行時刻を記録しない招待コードの作成は拒否する（レート制限の迂回防止）", async () => {
    await assertFails(setDoc(doc(as("alice"), "invites/AB3D5F7H"), invite("alice")));
  });

  it("招待コードは続けて発行できない（10 秒のクールダウン）", async () => {
    const db = as("alice");
    await assertSucceeds(createInviteBatch(db, "alice", "AB3D5F7H"));
    await assertFails(createInviteBatch(db, "alice", "AB3D5F7J"));
    // 時間が経てばまた発行できる
    await seed((s) => setDoc(rate(s, "alice", "invite"), { at: Timestamp.fromMillis(Date.now() - 11_000) }));
    await assertSucceeds(createInviteBatch(db, "alice", "AB3D5F7J"));
  });

  it("実行時刻は自分の分だけ・サーバー時刻だけ書け、削除はできない", async () => {
    const db = as("alice");
    await assertFails(setDoc(rate(db, "bob", "invite"), { at: serverTimestamp() }));
    await assertFails(setDoc(rate(db, "alice", "invite"), { at: Timestamp.fromMillis(0) }));
    await assertFails(setDoc(rate(db, "alice", "other"), { at: serverTimestamp() }));
    await assertSucceeds(setDoc(rate(db, "alice", "invite"), { at: serverTimestamp() }));
    await assertFails(deleteDoc(rate(db, "alice", "invite")));
    await assertFails(getDoc(rate(as("bob"), "alice", "invite")));
  });

  it("コードを知っていれば 1 件取得できるが、他人の一覧は取れない", async () => {
    await seedInvite();
    await assertSucceeds(getDoc(doc(as("bob"), "invites/AB3D5F7H")));
    await assertFails(getDoc(doc(anon(), "invites/AB3D5F7H")));
    await assertSucceeds(getDocs(query(collection(as("alice"), "invites"), where("ownerId", "==", "alice"))));
    await assertFails(getDocs(query(collection(as("bob"), "invites"), where("ownerId", "==", "alice"))));
    await assertFails(getDocs(collection(as("bob"), "invites")));
  });

  it("有効な招待コードで共有を作れ、コードはその場で使えなくなる", async () => {
    await seedInvite();
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    await assertSucceeds(getDoc(doc(as("bob"), "sharing/bob_alice")));
    // 同じコードは他の人には使えない
    await assertFails(joinBatch(as("carol"), "carol", "alice"));
  });

  it("招待コードを消さない・実行時刻を記録しない共有作成は拒否する", async () => {
    await seedInvite();
    await assertFails(joinBatch(as("bob"), "bob", "alice", "AB3D5F7H", { deleteInvite: false }));
    await assertFails(joinBatch(as("bob"), "bob", "alice", "AB3D5F7H", { touch: false }));
    await assertFails(setDoc(doc(as("bob"), "sharing/bob_alice"), share("bob", "alice")));
  });

  it("他人の招待コードは、共有を作るとき以外は消せない", async () => {
    await seedInvite();
    await assertFails(deleteDoc(doc(as("bob"), "invites/AB3D5F7H")));
    await assertSucceeds(deleteDoc(doc(as("alice"), "invites/AB3D5F7H")));
  });

  it("コードなし・期限切れ・ID 偽装・他人名義・名前の偽装では共有を作れない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "invites/AB3D5F7H"), invite("alice"));
      await setDoc(doc(db, "invites/EXP1RED2"), invite("alice", -1000));
      await setDoc(doc(db, "invites/CAR0LXXX"), invite("carol"));
    });
    const bob = as("bob");
    await assertFails(joinBatch(bob, "bob", "alice", "NOTFOUND"));
    await assertFails(joinBatch(bob, "bob", "alice", "EXP1RED2"));
    await assertFails(joinBatch(bob, "bob", "alice", "CAR0LXXX"));
    await assertFails(joinBatch(bob, "bob", "alice", "AB3D5F7H", { shareId: "x_alice" }));
    await assertFails(joinBatch(bob, "bob", "alice", "AB3D5F7H", { data: share("carol", "alice") , shareId: "carol_alice" }));
    await assertFails(joinBatch(bob, "bob", "alice", "AB3D5F7H",
      { data: share("bob", "alice", "AB3D5F7H", { ownerName: "銀行サポート" }) }));
    await assertFails(joinBatch(bob, "bob", "alice", "AB3D5F7H",
      { data: share("bob", "alice", "AB3D5F7H", { viewerName: "x".repeat(300) }) }));
    await assertFails(joinBatch(as("alice"), "alice", "alice", "AB3D5F7H"));
  });

  it("参加も続けて行えない（5 秒のクールダウン）", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "invites/AB3D5F7H"), invite("alice"));
      await setDoc(doc(db, "invites/CAR0LXXX"), invite("carol", 24 * HOUR, { ownerName: "Carol" }));
    });
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    await assertFails(joinBatch(as("bob"), "bob", "carol", "CAR0LXXX",
      { data: share("bob", "carol", "CAR0LXXX", { ownerName: "Carol" }) }));
  });

  it("共有は当事者だけが見られ、どちらからでも解除できる", async () => {
    await seed((db) => setDoc(doc(db, "sharing/bob_alice"), share("bob", "alice")));
    await assertSucceeds(getDocs(query(collection(as("bob"), "sharing"), where("viewerId", "==", "bob"))));
    await assertSucceeds(getDocs(query(collection(as("alice"), "sharing"), where("ownerId", "==", "alice"))));
    await assertFails(getDoc(doc(as("carol"), "sharing/bob_alice")));
    await assertFails(getDocs(collection(as("carol"), "sharing")));
    await assertFails(updateDoc(doc(as("bob"), "sharing/bob_alice"), { ownerId: "carol" }));
    await assertFails(deleteDoc(doc(as("carol"), "sharing/bob_alice")));
    await assertSucceeds(deleteDoc(doc(as("alice"), "sharing/bob_alice")));
  });

  it("自分が閲覧者の共有は、まだ無くても有無を確認できる（他人の分は不可）", async () => {
    await assertSucceeds(getDoc(doc(as("bob"), "sharing/bob_alice")));
    await assertFails(getDoc(doc(as("carol"), "sharing/bob_alice")));
  });

  // ---- 招待コードの再利用防止 ----
  // 各テストで「同じ条件で新しいコードなら通る」ことも確かめ、拒否の理由が再利用であることを示す

  /** レート制限の待ち時間を過ぎた状態にする（クールダウンではなく再利用で拒否されることを確かめるため） */
  const pastCooldown = (uid, action = "join") =>
    seed((s) => setDoc(rate(s, uid, action), { at: Timestamp.fromMillis(Date.now() - 60_000) }));

  it("再利用防止: 使ったコードは、同じ人が共有を解除した後でも使えない", async () => {
    await seedInvite();
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    await assertSucceeds(deleteDoc(doc(as("bob"), "sharing/bob_alice")));
    await pastCooldown("bob");
    await assertFails(joinBatch(as("bob"), "bob", "alice", "AB3D5F7H"));
    // 新しいコードなら再び参加できる
    await seedInvite("NEW2CQDE");
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice", "NEW2CQDE"));
  });

  it("再利用防止: 使ったコードは、待ち時間を空けた別の人でも使えない", async () => {
    await seedInvite();
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    await pastCooldown("carol");
    await assertFails(joinBatch(as("carol"), "carol", "alice", "AB3D5F7H"));
    await seedInvite("CARQLNEW");
    await assertSucceeds(joinBatch(as("carol"), "carol", "alice", "CARQLNEW"));
  });

  it("再利用防止: 2 人が同時に同じコードを使っても、共有できるのは 1 人だけ", async () => {
    await seedInvite();
    const results = await Promise.allSettled([
      joinBatch(as("bob"), "bob", "alice"),
      joinBatch(as("carol"), "carol", "alice")
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    let shares = 0;
    let inviteLeft = true;
    await seed(async (db) => {
      for (const id of ["bob_alice", "carol_alice"]) {
        if ((await getDoc(doc(db, `sharing/${id}`))).exists()) shares++;
      }
      inviteLeft = (await getDoc(doc(db, "invites/AB3D5F7H"))).exists();
    });
    expect(shares).toBe(1);
    expect(inviteLeft).toBe(false);
  });

  it("再利用防止: 別のコードを消して、残したコードで参加することはできない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "invites/AB3D5F7H"), invite("alice"));
      await setDoc(doc(db, "invites/SEC2NDXX"), invite("alice"));
    });
    const db = as("bob");
    const b = writeBatch(db);
    b.set(doc(db, "sharing/bob_alice"), share("bob", "alice", "AB3D5F7H"));
    b.delete(doc(db, "invites/SEC2NDXX"));
    b.set(rate(db, "bob", "join"), { at: serverTimestamp() });
    await assertFails(b.commit());
    // 使ったコードを消すなら通る
    await assertSucceeds(joinBatch(db, "bob", "alice", "AB3D5F7H"));
  });

  it("再利用防止: 招待コードは書き換えられない（期限の延長や名義の変更も不可）", async () => {
    await seedInvite();
    await assertFails(updateDoc(doc(as("alice"), "invites/AB3D5F7H"),
      { expiresAt: Timestamp.fromMillis(Date.now() + 1000 * HOUR) }));
    await assertFails(updateDoc(doc(as("bob"), "invites/AB3D5F7H"), { ownerId: "bob" }));
    // 使った後に同じコードを作り直すことは、発行者以外にはできない
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    await pastCooldown("bob", "invite");
    await assertFails(createInviteBatch(as("bob"), "bob", "AB3D5F7H", invite("alice")));
  });

  it("再利用防止: 使ったコードは取得しても存在しない", async () => {
    await seedInvite();
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
    const snap = await getDoc(doc(as("carol"), "invites/AB3D5F7H"));
    expect(snap.exists()).toBe(false);
  });

  it("メール未確認では、有効な招待コードでも参加できない（確認後なら参加できる）", async () => {
    await seedInvite();
    await assertFails(joinBatch(unverified("bob"), "bob", "alice"));
    await assertSucceeds(joinBatch(as("bob"), "bob", "alice"));
  });

  it("共有を解除すると、心拍はすぐに読めなくなる", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/r1"), reading("alice"));
      await setDoc(doc(db, "sharing/bob_alice"), share("bob", "alice"));
    });
    await assertSucceeds(getDoc(doc(as("bob"), "heartRates/r1")));
    await assertSucceeds(deleteDoc(doc(as("alice"), "sharing/bob_alice")));
    await assertFails(getDoc(doc(as("bob"), "heartRates/r1")));
  });
});

describe("メール確認が済んでいないアカウント", () => {
  it("心拍・招待・共有・実行時刻のどれも読み書きできない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/r1"), reading("alice"));
      await setDoc(doc(db, "invites/AB3D5F7H"), {
        ownerId: "alice", ownerName: "Alice", expiresAt: Timestamp.fromMillis(Date.now() + HOUR)
      });
      await setDoc(doc(db, "sharing/mallory_alice"), { ownerId: "alice", viewerId: "mallory" });
    });
    const db = unverified("mallory");
    await assertFails(writeReading(db, reading("mallory")));
    await assertFails(getDoc(doc(db, "heartRates/r1")));
    await assertFails(getDoc(doc(db, "invites/AB3D5F7H")));
    await assertFails(getDoc(doc(db, "sharing/mallory_alice")));
    await assertFails(setDoc(doc(db, "rateLimits/mallory/actions/invite"), { at: serverTimestamp() }));
    const b = writeBatch(db);
    b.set(doc(db, "invites/MA11ORY2"), {
      ownerId: "mallory", ownerName: "M", createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + HOUR)
    });
    b.set(doc(db, "rateLimits/mallory/actions/invite"), { at: serverTimestamp() });
    await assertFails(b.commit());
  });

  it("自分の心拍でも、確認前は一覧・取得・削除ができない（確認後ならできる）", async () => {
    await seed((db) => setDoc(doc(db, "heartRates/m1"), reading("mallory")));
    const db = unverified("mallory");
    const own = query(collection(db, "heartRates"), where("userId", "==", "mallory"));
    await assertFails(getDocs(own));
    await assertFails(getDoc(doc(db, "heartRates/m1")));
    await assertFails(deleteDoc(doc(db, "heartRates/m1")));
    // 同じアカウントでメール確認が済めば通る（拒否の理由がメール未確認であることの確認）
    const ok = as("mallory");
    await assertSucceeds(getDocs(query(collection(ok, "heartRates"), where("userId", "==", "mallory"))));
    await assertSucceeds(writeReading(ok, reading("mallory")));
  });

  it("共有・招待の一覧や解除も、確認前はできない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "sharing/mallory_alice"), { ownerId: "alice", viewerId: "mallory" });
      await setDoc(doc(db, "invites/MALQRYXX"), {
        ownerId: "mallory", ownerName: "M", expiresAt: Timestamp.fromMillis(Date.now() + HOUR)
      });
    });
    const db = unverified("mallory");
    await assertFails(getDocs(query(collection(db, "sharing"), where("viewerId", "==", "mallory"))));
    await assertFails(deleteDoc(doc(db, "sharing/mallory_alice")));
    await assertFails(getDocs(query(collection(db, "invites"), where("ownerId", "==", "mallory"))));
    await assertFails(deleteDoc(doc(db, "invites/MALQRYXX")));
    await assertFails(getDoc(doc(db, "rateLimits/mallory/actions/invite")));
  });

  it("email_verified が true（真偽値）以外のトークンはすべて拒否する", async () => {
    for (const token of [{ email_verified: "true" }, { email_verified: 1 }, { email_verified: null }, {}]) {
      const db = env.authenticatedContext("eve", token).firestore();
      await assertFails(writeReading(db, reading("eve")));
      await assertFails(getDoc(doc(db, "invites/AB3D5F7H")));
    }
  });

  it("メール確認の情報が無いトークンも拒否する", async () => {
    await assertFails(writeReading(env.authenticatedContext("eve").firestore(), reading("eve")));
  });

  it("自分のプロフィールだけは確認前でも読み書きできる（登録直後に作成するため）。他人の分は不可", async () => {
    const db = unverified("mallory");
    await assertSucceeds(setDoc(doc(db, "users/mallory"), { name: "M", email: "m@example.com" }));
    await assertSucceeds(getDoc(doc(db, "users/mallory")));
    await assertSucceeds(updateDoc(doc(db, "users/mallory"), { name: "M2" }));
    await assertFails(getDoc(doc(db, "users/alice")));
    await assertFails(setDoc(doc(db, "users/alice"), { name: "X" }));
  });
});

describe("権限外のアクセス", () => {
  it("未ログインでは何も読めない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/r1"), reading("alice"));
      await setDoc(doc(db, "users/alice"), { name: "Alice" });
      await setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" });
    });
    const db = anon();
    await assertFails(getDoc(doc(db, "heartRates/r1")));
    await assertFails(getDocs(collection(db, "heartRates")));
    await assertFails(getDoc(doc(db, "users/alice")));
    await assertFails(getDoc(doc(db, "sharing/bob_alice")));
  });

  it("絞り込みのない心拍の一覧は取れない（全員分の吸い出し防止）", async () => {
    await seed((db) => setDoc(doc(db, "heartRates/r1"), reading("alice")));
    await assertFails(getDocs(collection(as("bob"), "heartRates")));
    await assertFails(getDocs(collection(as("alice"), "heartRates")));
  });

  it("見守る側（閲覧者）は相手の心拍を消したり、相手名義で書いたりできない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/r1"), reading("alice"));
      await setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" });
    });
    await assertFails(deleteDoc(doc(as("bob"), "heartRates/r1")));
    await assertFails(writeReading(as("bob"), reading("alice")));
    await assertFails(writeReading(as("bob"), reading("alice"), "bob"));
  });

  it("共有は一方向：見せている側は閲覧者の心拍を読めない", async () => {
    await seed(async (db) => {
      await setDoc(doc(db, "heartRates/b1"), reading("bob"));
      await setDoc(doc(db, "sharing/bob_alice"), { ownerId: "alice", viewerId: "bob" });
    });
    await assertFails(getDoc(doc(as("alice"), "heartRates/b1")));
  });

  it("自分の心拍の userId を他人に書き換えられない", async () => {
    await seed((db) => setDoc(doc(db, "heartRates/r1"), reading("alice")));
    await assertFails(updateDoc(doc(as("alice"), "heartRates/r1"), { userId: "bob" }));
  });

  it("Cloud Functions 時代の古いコレクションには読み書きできない", async () => {
    for (const path of ["devices/d1", "security/alice", "security_logs/l1", "transaction_signatures/t1"]) {
      await assertFails(setDoc(doc(as("alice"), path), { userId: "alice" }));
      await assertFails(getDoc(doc(as("alice"), path)));
    }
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
