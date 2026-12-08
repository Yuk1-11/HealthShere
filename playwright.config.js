import { defineConfig, devices } from "@playwright/test";

// E2E テスト（Firebase Emulator が必要）
// 実行: npm run test:e2e （Emulator を起動して Playwright を実行します）
const PORT = 5179;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure"
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    // 既に存在する環境変数は .env より優先されるので、本番の設定には接続しない
    env: {
      VITE_USE_EMULATOR: "true",
      VITE_FIREBASE_API_KEY: "demo-api-key",
      VITE_AUTH_DOMAIN: "demo-healthshare.firebaseapp.com",
      VITE_PROJECT_ID: "demo-healthshare",
      VITE_STORAGE_BUCKET: "",
      VITE_MESSAGING_SENDER_ID: "",
      VITE_APP_ID: "demo-app"
    }
  }
});
