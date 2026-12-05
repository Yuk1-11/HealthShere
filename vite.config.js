import { defineConfig } from "vite";
import { resolve } from "node:path";

// Web ダッシュボードは web/ 配下。.env はリポジトリ直下に置く。
export default defineConfig({
  root: "web",
  envDir: "..",
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "web/index.html"),
        dashboard: resolve(import.meta.dirname, "web/dashboard.html")
      }
    }
  }
});
