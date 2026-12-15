// 登録 → メール確認 → ログイン → 心拍表示 → 招待コードで家族共有 までの E2E テスト
import { test, expect } from "@playwright/test";

const PROJECT = "demo-healthshare";
const AUTH = "http://127.0.0.1:9099";
const FIRESTORE = "http://127.0.0.1:8080";
const PASSWORD = "Hs!e2eTest9";

const uniqueEmail = (name) => `${name}-${Date.now()}@example.test`;

/** Emulator に届いた確認メールのリンクを開いてメールアドレスを確認済みにする */
async function verifyEmail(request, email) {
  await expect.poll(async () => {
    const res = await request.get(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`);
    const { oobCodes } = await res.json();
    return oobCodes.some((c) => c.email === email && c.requestType === "VERIFY_EMAIL");
  }).toBe(true);
  const res = await request.get(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`);
  const { oobCodes } = await res.json();
  const code = oobCodes.filter((c) => c.email === email && c.requestType === "VERIFY_EMAIL").at(-1);
  const verified = await request.get(code.oobLink);
  expect(verified.ok()).toBeTruthy();
}

async function register(page, request, { email, name }) {
  await page.goto("/index.html");
  await page.locator("#emailInput").fill(email);
  await page.locator("#passwordInput").fill(PASSWORD);
  await page.locator("#nameInput").fill(name);
  await page.locator("#registerBtn").click();
  await expect(page.getByText("登録メールを送信しました")).toBeVisible();
  await verifyEmail(request, email);
}

async function login(page, email) {
  await page.goto("/index.html");
  await page.locator("#emailInput").fill(email);
  await page.locator("#passwordInput").fill(PASSWORD);
  await page.locator("#loginBtn").click();
  await page.waitForURL(/dashboard\.html/);
  await expect(page.locator("#dashboard")).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  await request.delete(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`);
  await request.delete(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
});

test("未ログインでダッシュボードを開くとログインを求められる", async ({ page }) => {
  await page.goto("/dashboard.html");
  await expect(page.locator("#authRequired")).toBeVisible();
  await expect(page.locator("#dashboard")).toBeHidden();
});

test("メール未確認ではログインできない", async ({ page, request }) => {
  const email = uniqueEmail("unverified");
  await page.goto("/index.html");
  await page.locator("#emailInput").fill(email);
  await page.locator("#passwordInput").fill(PASSWORD);
  await page.locator("#nameInput").fill("未確認");
  await page.locator("#registerBtn").click();
  await expect(page.getByText("登録メールを送信しました")).toBeVisible();

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#loginBtn").click();
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/index\.html/);
});

test("心拍の表示と、招待コードによる家族共有", async ({ browser, request }) => {
  const alice = { email: uniqueEmail("alice"), name: "アリス" };
  const bob = { email: uniqueEmail("bob"), name: "ボブ" };

  // --- アリス: 登録・ログイン・心拍データ追加 ---
  const aliceCtx = await browser.newContext();
  const alicePage = await aliceCtx.newPage();
  await register(alicePage, request, alice);
  await login(alicePage, alice.email);

  await expect(alicePage.locator("#userName")).toHaveText(alice.name);
  await expect(alicePage.locator("#currentHeartRate")).toHaveText("--");

  await alicePage.locator("#testDataBtn").click();
  await expect(alicePage.locator("#currentHeartRate")).toHaveText(/^\d{2,3}$/);
  await expect(alicePage.locator("#historyTableBody tr").first()).toBeVisible();
  await expect(alicePage.locator("#dataCount")).not.toHaveText("0");
  const aliceBpm = await alicePage.locator("#currentHeartRate").textContent();

  // --- アリス: 招待コードを発行 ---
  await alicePage.locator("#createInviteBtn").click();
  const codeEl = alicePage.locator("#inviteList .invite-code").first();
  await expect(codeEl).toBeVisible();
  const code = (await codeEl.textContent()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);

  // --- ボブ: 登録・ログイン・コード入力 ---
  const bobCtx = await browser.newContext();
  const bobPage = await bobCtx.newPage();
  await register(bobPage, request, bob);
  await login(bobPage, bob.email);
  await expect(bobPage.locator("#peopleList .person-card")).toHaveCount(1);

  // 間違ったコードは拒否される
  await bobPage.locator("#inviteCodeInput").fill("ZZZZ-ZZZZ");
  await bobPage.locator("#acceptInviteForm button[type=submit]").click();
  await expect(bobPage.locator("#alertText")).toHaveText(/見つかりません|無効か期限切れ/);

  await bobPage.locator("#inviteCodeInput").fill(code);
  await bobPage.locator("#acceptInviteForm button[type=submit]").click();
  await expect(bobPage.locator("#alertText")).toContainText("見守れるようになりました");

  // ボブはアリスの心拍を見られる
  await expect(bobPage.locator("#peopleList .person-card")).toHaveCount(2);
  await expect(bobPage.locator("#viewingName")).toHaveText(alice.name);
  await expect(bobPage.locator("#currentHeartRate")).toHaveText(aliceBpm);
  await expect(bobPage.locator("#watchingList")).toContainText(alice.name);
  // 他人のデータにはテストデータ追加ボタンを出さない
  await expect(bobPage.locator("#testDataBtn")).toBeHidden();

  // カードで自分の表示に戻せる
  await bobPage.locator("#peopleList .person-card").first().click();
  await expect(bobPage.locator("#viewingName")).toHaveText("自分");
  await expect(bobPage.locator("#currentHeartRate")).toHaveText("--");

  // アリス側には見守る人としてボブが表示される
  await expect(alicePage.locator("#viewerList")).toContainText(bob.name);
  // 使ったコードはアリスの招待一覧から消える
  await expect(alicePage.locator("#inviteList")).not.toContainText(code);

  // --- 使用済みのコードは別の人（キャロル）には使えない ---
  const carol = { email: uniqueEmail("carol"), name: "キャロル" };
  const carolCtx = await browser.newContext();
  const carolPage = await carolCtx.newPage();
  await register(carolPage, request, carol);
  await login(carolPage, carol.email);
  await carolPage.locator("#inviteCodeInput").fill(code);
  await carolPage.locator("#acceptInviteForm button[type=submit]").click();
  await expect(carolPage.locator("#alertText")).toContainText("使用済み");
  await expect(carolPage.locator("#peopleList .person-card")).toHaveCount(1);
  await carolCtx.close();

  // --- アリスが共有を解除するとボブの一覧から消える ---
  alicePage.once("dialog", (dialog) => dialog.accept());
  await alicePage.locator("#viewerList button").first().click();
  await expect(alicePage.locator("#toast")).toContainText("共有を解除しました");
  await expect(bobPage.locator("#peopleList .person-card")).toHaveCount(1);
  await expect(bobPage.locator("#watchingList")).not.toContainText(alice.name);

  await aliceCtx.close();
  await bobCtx.close();
});

test("期間の切り替えは再読み込み後も保たれる", async ({ page, request }) => {
  const carol = { email: uniqueEmail("carol"), name: "キャロル" };
  await register(page, request, carol);
  await login(page, carol.email);
  await expect(page.locator('#timeRange [data-range="24h"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('#timeRange [data-range="7d"]').click();
  await expect(page.locator('#timeRange [data-range="7d"]')).toHaveAttribute("aria-checked", "true");
  await page.reload();
  await expect(page.locator('#timeRange [data-range="7d"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#connStatus")).toHaveAttribute("data-state", "online");

  // オフラインになると表示が変わり、戻ると復帰する
  await page.context().setOffline(true);
  await expect(page.locator("#connStatus")).toHaveAttribute("data-state", "offline");
  await expect(page.locator("#connStatus")).toContainText("オフライン");
  await page.context().setOffline(false);
  await expect(page.locator("#connStatus")).toHaveAttribute("data-state", "online");
});

test("ログアウトすると、ブラウザに保存した心拍データのキャッシュも消える", async ({ page, request }) => {
  const carol = { email: uniqueEmail("carol"), name: "キャロル" };
  await register(page, request, carol);
  await login(page, carol.email);
  await page.locator("#testDataBtn").click();
  await expect(page.locator("#currentHeartRate")).toHaveText(/^\d{2,3}$/);

  const firestoreDbs = () => page.evaluate(async () =>
    (await indexedDB.databases()).map((d) => d.name).filter((n) => n?.startsWith("firestore/")));
  // ログイン中は Firestore のキャッシュがある
  await expect.poll(async () => (await firestoreDbs()).some((n) => n.endsWith("/main"))).toBe(true);

  await page.locator("#logoutBtn").click();
  await page.waitForURL(/index\.html/);
  await expect.poll(async () => (await firestoreDbs()).filter((n) => n.endsWith("/main"))).toEqual([]);
});

/** Emulator の管理者権限で心拍を書き込む（ルールを通さない。アプリ以外から届いた記録の代わり） */
async function writeReadingAsAdmin(request, uid, bpm, minutesAgo) {
  const ms = Date.now() - minutesAgo * 60 * 1000;
  const id = `${uid}_${Math.floor(ms / 60000)}`;
  const res = await request.post(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/heartRates?documentId=${id}`,
    {
      headers: { Authorization: "Bearer owner" },
      data: {
        fields: {
          userId: { stringValue: uid },
          heartRate: { integerValue: String(bpm) },
          timestamp: { timestampValue: new Date(ms).toISOString() },
          source: { stringValue: "healthkit" }
        }
      }
    }
  );
  expect(res.ok()).toBeTruthy();
}

async function uidOf(request, email) {
  const res = await request.post(
    `${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`,
    { headers: { Authorization: "Bearer owner" }, data: {} }
  );
  const { userInfo } = await res.json();
  return userInfo.find((u) => u.email === email).localId;
}

test("異常心拍: 一瞬の注意では知らせず、続いたら知らせ、正常に戻ったらそれも知らせる", async ({ page, request }) => {
  const dave = { email: uniqueEmail("dave"), name: "デイブ" };
  await register(page, request, dave);
  const uid = await uidOf(request, dave.email);
  await login(page, dave.email);

  // 注意 1 回だけ → 知らせない
  await writeReadingAsAdmin(request, uid, 72, 6);
  await writeReadingAsAdmin(request, uid, 110, 4);
  await expect(page.locator("#currentHeartRate")).toHaveText("110");
  await expect(page.locator("#alertBanner")).toBeHidden();

  // 注意が 3 回続いた → 知らせる
  await writeReadingAsAdmin(request, uid, 115, 3);
  await writeReadingAsAdmin(request, uid, 112, 2);
  await expect(page.locator("#alertBanner")).toBeVisible();
  await expect(page.locator("#alertText")).toContainText("115 bpm と高い状態です");

  // 危険に悪化 → すぐ知らせる
  await writeReadingAsAdmin(request, uid, 165, 1);
  await expect(page.locator("#alertText")).toContainText("165 bpm");
  await expect(page.locator("#alertBanner")).toHaveClass(/alert-danger/);

  // 正常に戻った → そのことを知らせる
  await writeReadingAsAdmin(request, uid, 78, 0);
  await expect(page.locator("#alertText")).toContainText("正常に戻りました");
});
