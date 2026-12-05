import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.js"],
    // ルールのテストは Emulator が必要なので npm run test:rules で別に実行する
    exclude: process.env.FIRESTORE_EMULATOR_HOST ? [] : ["tests/firestore.rules.test.js"]
  }
});
