<div align="center">

# ❤️ HealthShare

### Apple Watch / iPhone / Web Heart Rate Sharing Platform

Apple Watchで取得した心拍数をiPhone経由でFirebaseに保存し、
Webダッシュボードからリアルタイムで確認・共有できる健康管理プラットフォームです。

![Swift](https://img.shields.io/badge/Swift-iOS-orange)
![SwiftUI](https://img.shields.io/badge/SwiftUI-iOS-blue)
![Firebase](https://img.shields.io/badge/Firebase-Backend-yellow)
![Vite](https://img.shields.io/badge/Vite-Frontend-blue)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

---

## 📖 Overview

**HealthShare**は、Apple Watchから取得した心拍データをiPhone経由でFirebaseへ送信し、Webブラウザからリアルタイムに確認・共有することを目指した健康管理プラットフォームです。

家族や介護者などが離れた場所から心拍数を確認できる仕組みを想定しています。

### 💡 主な利用シーン

* 👴 **高齢者の見守り**
* 👨‍👩‍👧 **家族の健康管理**
* ❤️ **大切な人との健康状態の共有**

---

## 🏗 System Architecture

```text
┌─────────────────┐
│   Apple Watch   │
│  心拍数を取得     │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│    iPhone App   │
│ Swift / SwiftUI │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│     Firebase    │
│ Auth/Firestore  │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Web Dashboard  │
│ HTML / CSS / JS │
└─────────────────┘
```

### データの流れ

**Apple Watch → iPhone → Firebase → Web Dashboard**

---

## 🚀 Features

### ⌚ Apple Watch / 📱 iPhone（`ios/`）

* ❤️ ヘルスケア（HealthKit）から心拍数を読み取り、バックグラウンドでも自動送信
* ⚡ Watch アプリの「ライブ計測」で数秒おきのリアルタイム送信（WatchConnectivity）
* 🔐 Web と同じアカウントでログイン（Firebase Authentication）
* 🔁 サンプル UUID をドキュメント ID にして二重登録を防止
* 👨‍👩‍👧 「家族」タブ：招待コードの発行・参加、見守っている人の最新心拍、共有の解除
* 📈 心拍の履歴グラフ（自分・見守っている家族、1時間〜7日間）と統計・注意/危険の記録一覧
* 🔑 ログイン画面からパスワード再設定メールを送信
* 🔔 見守っている人の異常心拍をローカル通知（アプリ動作中＋バックグラウンド更新）
* ⌚ Apple Watch アプリでも見守っている家族の最新心拍を表示（iPhone 経由で受信）
* 🧹 90 日より古い自分の心拍データを 1 日 1 回自動削除

### 🌐 Web ダッシュボード（`web/`）

* 📈 リアルタイム更新のグラフ・統計・履歴（1時間〜7日間）
* 🚨 異常心拍（危険/注意）のバナー＋ブラウザ通知、30分以上データが途絶えたときの警告
* 👨‍👩‍👧 招待コードによる家族共有（発行・参加・解除）と、表示する人の切り替え
* 📄 CSV エクスポート
* 👀 「見守り」カードで自分と家族の最新心拍・状態・経過時間をひと目で確認し、クリックで切り替え
* 🌗 ライト / ダークモード自動対応、スマホ表示対応、キーボード操作・スクリーンリーダー対応
* 📶 オフラインでも保存済みデータを表示（Firestore のローカルキャッシュ）、接続状態の表示、エラー時の自動再接続
* 🧑‍💻 アカウント登録・メール認証・プロフィール・パスワード変更・パスワード再設定メール・退会（退会時は心拍・共有・招待もすべて削除）

### 🔒 Security

* 🛡️ Firestore Security Rules（値の検証、共有相手だけが読める、記録は改ざん不可）
* 🎟️ 招待コードは 24 時間・使い捨て（ルールで強制）、表示名の偽装も拒否
* ⏱️ 招待の発行・参加はサーバー側でレート制限（Cloud Functions なしでルールだけで実現）
* 🔑 パスワード変更・再設定は Firebase Authentication の正式な手順、アカウントの有無を推測させないメッセージ
* 🧱 Hosting に CSP・HSTS などのセキュリティヘッダー
* 🧪 ルールのテスト（不正アクセス・権限外の閲覧・レート制限の迂回などを検証）と E2E テスト
* ✉️ メールアドレス確認済みのアカウントだけがデータにアクセスできる（ルールで強制）
* 🧹 ログアウト時にブラウザ内の心拍キャッシュを削除、iPhone のログは伏せ字
* 📦 依存パッケージの脆弱性チェック（CI の `npm audit`・Dependabot）
* 詳細: [Docs/security.md](Docs/security.md) / [ISMS に基づく診断](Docs/isms-assessment.md) / [脆弱性の報告](SECURITY.md) / [Docs/data-model.md](Docs/data-model.md)

---

## 📂 Project Structure

```text
HealthShare/
├── web/                    Web ダッシュボード（Vite）
│   ├── index.html          ログイン・登録・プロフィール
│   ├── dashboard.html      心拍ダッシュボード・家族共有
│   ├── src/
│   │   ├── heart-rate.js   判定・集計ロジック（テスト対象）
│   │   ├── sharing.js      招待コード・共有
│   │   ├── data-cleanup.js 退会時の削除・90日より古いデータの削除
│   │   ├── dashboard.js / app.js / firebase.js
│   │   └── *.css           tokens.css がデザイントークン（iOS の Theme.swift と同じ色）
│   └── public/             favicon など
├── ios/                    iPhone + Apple Watch アプリ（SwiftUI）→ ios/README.md
│   ├── HealthShare/        iPhone アプリ
│   ├── HealthShareWatch/   Apple Watch アプリ
│   ├── Shared/             両方で使う判定ロジック・データ形式・デザイントークン
│   └── project.yml         XcodeGen の設定（.xcodeproj はここから生成）
├── tests/                  Vitest（ロジック・Firestore ルール）
├── e2e/                    Playwright の E2E テスト（Emulator 上で登録〜家族共有）
├── .github/                CI（GitHub Actions）・Issue / PR テンプレート
├── Docs/                   設計ドキュメント（data-model.md / security.md / architecture.md など）
├── firestore.rules         Firestore セキュリティルール（サーバー側の検証はすべてここ）
├── firestore.indexes.json
├── firebase.json
└── vite.config.js
```

---

## 🛠 Tech Stack

| 技術 | 用途 |
| --- | --- |
| **Swift / SwiftUI** | iPhone / Apple Watch アプリ |
| **HealthKit / WatchConnectivity** | 心拍の取得・Watch→iPhone 送信 |
| **Firebase Authentication / Firestore** | 認証・データ保存・リアルタイム配信 |
| **Vite / Chart.js** | Web ダッシュボード |
| **Vitest / @firebase/rules-unit-testing / Playwright** | テスト |

---

## 💰 無料で運用する（Firebase Spark プラン）

HealthShare は **Firebase の無料プラン（Spark）だけで動く**ように作っています。
有料プラン（Blaze）が必要な Cloud Functions と FCM プッシュ通知は使わず、その役割をアプリ側で行います。

| 本来サーバーでやること | HealthShare での代わり |
| --- | --- |
| 異常値のプッシュ通知 | iPhone アプリが Firestore を監視してローカル通知 / Web はブラウザ通知 |
| 退会時のデータ削除 | Web の退会処理がブラウザから自分のデータを削除 |
| 古いデータの削除 | 本人の iPhone / Web が 90 日より古い心拍を 1 日 1 回削除 |
| 入力値の検証 | Firestore Security Rules |
| レート制限 | ルール + `rateLimits` コレクション（同じバッチで実行時刻の記録を必須にする） |

無料枠の目安（プロジェクト全体・1 日あたり）は、Firestore の書き込み 2 万件・読み取り 5 万件・削除 2 万件、保存容量 1 GiB です。
家族数人で使う分には十分ですが、Watch の「ライブ計測」は 15 秒に 1 件書き込むので、1 日中つけっぱなしにすると
1 人で約 5,800 件になります。Spark プランでは上限を超えるとその日は止まるだけで、料金は発生しません。

## ⚙️ Development Setup

### 1. Web

```bash
git clone https://github.com/Yuk1-11/HealthShere.git
cd HealthShere
npm install
cp .env.example .env   # Firebase の Web アプリ設定を記入（.env はコミットされません）
npm run dev            # http://localhost:5173/ → ログイン、/dashboard.html → ダッシュボード
```

開発サーバーではダッシュボードに「🧪 テストデータ追加」ボタンが出るので、Watch がなくても動作確認できます。

### 2. Firebase

```bash
npm install -g firebase-tools
firebase login
firebase use --add                 # 自分のプロジェクトを選択
firebase deploy --only firestore   # ルールとインデックス
firebase deploy --only hosting     # Web を公開する場合（ビルドは自動で実行）
```

Firebase コンソールで **Authentication → メール/パスワード** を有効にしてください。
プランは Spark（無料）のままで大丈夫です。インデックスのデプロイ時に「使っていないインデックスを削除するか」と聞かれたら削除して構いません。

### 3. iPhone / Apple Watch

[ios/README.md](ios/README.md) を参照（XcodeGen でプロジェクト生成 → `GoogleService-Info.plist` を配置 → 実機で実行）。

### 4. テスト

```bash
npm test             # 心拍判定・集計・招待コードのテスト
npm run test:rules   # Firestore ルールのテスト（Java と firebase-tools が必要）
npm run test:e2e     # E2E テスト（Java と firebase-tools が必要。初回は npx playwright install chromium）
```

GitHub に push すると、GitHub Actions（`.github/workflows/ci.yml`）で同じテストとビルドが自動で実行されます。

---

## 👨‍👩‍👧 家族共有の使い方

1. 見守られる人がダッシュボードの「招待コードを発行」を押し、表示された 8 文字のコードを伝える（24 時間有効・1 人につき 1 コード）
2. 見守る人が自分のアカウントでダッシュボードを開き、「家族の心拍を見る」にコードを入力
3. 見守る人の画面上部「表示中」で相手を選ぶと心拍が見られ、異常値はバナーと通知で届く

iPhone アプリの「家族」タブでも、同じ招待コードで発行・参加・解除ができます。

共有の解除は、どちらの画面からでもできます。

---

## 📊 Roadmap

* [x] ⌚ Apple Watch から心拍データを取得
* [x] 📱 iPhone と Apple Watch の連携（WatchConnectivity）
* [x] ❤️ HealthKit との連携（バックグラウンド配信）
* [x] ☁️ Firebase への心拍データ自動送信
* [x] 📈 Web ダッシュボードのリアルタイムグラフ
* [x] 🚨 心拍数の異常検知・通知（Web）
* [x] 👨‍👩‍👧 家族共有機能
* [x] 🔒 Firebase Security Rules の強化
* [x] 🧪 単体テスト・ルールテスト
* [x] 📲 iPhone への異常通知（無料プランで動くローカル通知方式）
* [x] 👨‍👩‍👧 iPhone アプリでの家族共有
* [x] 🧹 古いデータの自動削除（90 日）・退会時のデータ削除
* [x] 🤖 CI（GitHub Actions）・Issue / PR テンプレート
* [x] 🧪 E2E テスト（Playwright + Firebase Emulator）
* [x] ⌚ Apple Watch での家族の心拍表示
* [x] 🎨 Web / iPhone / Apple Watch のデザイン統一（ライト / ダーク対応）
* [x] 🛡️ 招待コードの使い捨て・サーバー側レート制限・セキュリティヘッダー
* [x] 📈 iPhone アプリでの履歴グラフ（自分・家族）とパスワード再設定
* [ ] 🧱 Firebase App Check（不正クライアントの遮断）

> ⚠️ HealthShare は医療機器ではありません。異常値の判定は目安です。

---

## 🤝 Contributing

HealthShareへの貢献を歓迎します。

1. **Fork**する
2. **Branch**を作成する
3. 変更を加える
4. **Commit**する
5. **Pull Request**を送信する

バグ報告や機能提案は、GitHub Issuesからお願いします。

---

## 📜 License

This project is licensed under the **MIT License**.

---

<div align="center">

### Made with ❤️ for Health Monitoring

</div>
