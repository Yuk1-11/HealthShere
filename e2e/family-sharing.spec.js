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
  const codeEl = alicePage.locator("#inviteList code, #inviteList .invite-code").first();
  await expect(codeEl).toBeVisible();
  const code = (await codeEl.textContent()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);

  // --- ボブ: 登録・ログイン・コード入力 ---
  const bobCtx = await browser.newContext();
  const bobPage = await bobCtx.newPage();
  await register(bobPage, request, bob);
  await login(bobPage, bob.email);
  await expect(bobPage.locator("#personSelect option")).toHaveCount(1);

  // 間違ったコードは拒否される
  await bobPage.locator("#inviteCodeInput").fill("ZZZZ-ZZZZ");
  await bobPage.locator("#acceptInviteForm button[type=submit]").click();
  await expect(bobPage.locator("#alertText")).toHaveText(/見つかりません|無効か期限切れ/);

  await bobPage.locator("#inviteCodeInput").fill(code);
  await bobPage.locator("#acceptInviteForm button[type=submit]").click();
  await expect(bobPage.locator("#alertText")).toContainText("見守れるようになりました");

  // ボブはアリスの心拍を見られる
  await expect(bobPage.locator("#personSelect option")).toHaveCount(2);
  await expect(bobPage.locator("#currentHeartRate")).toHaveText(aliceBpm);
  await expect(bobPage.locator("#watchingList")).toContainText(alice.name);
  // 他人のデータにはテストデータ追加ボタンを出さない
  await expect(bobPage.locator("#testDataBtn")).toBeHidden();

  // アリス側には見守る人としてボブが表示される
  await expect(alicePage.locator("#viewerList")).toContainText(bob.name);

  // --- アリスが共有を解除するとボブの一覧から消える ---
  alicePage.once("dialog", (dialog) => dialog.accept());
  await alicePage.locator("#viewerList button").first().click();
  await expect(bobPage.locator("#personSelect option")).toHaveCount(1);
  await expect(bobPage.locator("#watchingList")).not.toContainText(alice.name);

  await aliceCtx.close();
  await bobCtx.close();
});
