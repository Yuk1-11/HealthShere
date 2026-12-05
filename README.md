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
* 💰 1時間ごとにまとめて送信し、Firebase の無料枠に収まるように設計（下記「無料で運用する」）

### 🌐 Web ダッシュボード（`web/`）

* 📈 リアルタイム更新のグラフ・統計・履歴（1時間〜7日間）
* 🚨 異常心拍（危険/注意）のバナー＋ブラウザ通知、30分以上データが途絶えたときの警告
* 👨‍👩‍👧 招待コードによる家族共有（発行・参加・解除）と、表示する人の切り替え
* 📄 CSV エクスポート
* 🧑‍💻 アカウント登録・メール認証・プロフィール・パスワード変更・退会

### 🔒 Security

* 🛡️ Firestore Security Rules（値の検証、共有相手だけが読める、記録は改ざん不可）
* 🧪 ルールのテスト（`tests/firestore.rules.test.js`）
* 詳細: [Docs/data-model.md](Docs/data-model.md)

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
│   │   ├── dashboard.js / app.js / firebase.js
│   │   └── *.css
│   └── experimental/       2FA・TLS/Kerberos 風認証の実験コード（本番ビルド対象外）
├── ios/                    iPhone + Apple Watch アプリ（SwiftUI）→ ios/README.md
├── tests/                  Vitest（ロジック・Firestore ルール）
├── Docs/                   設計ドキュメント
├── firestore.rules         Firestore セキュリティルール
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
| **Vitest / @firebase/rules-unit-testing** | テスト |

---

## ⚙️ Development Setup

### 1. Web

```bash
git clone https://github.com/Yuk1-11/HealthShere.git
cd HealthShere
npm install
cp .env.example .env   # Firebase の Web アプリ設定を記入
npm run dev            # http://localhost:5173/ → ログイン、/dashboard.html → ダッシュボード
```

開発サーバーではダッシュボードに「🧪 テストデータ追加」ボタンが出るので、Watch がなくても動作確認できます。

### 2. Firebase

```bash
npm install -g firebase-tools
firebase login
firebase use --add                 # 自分のプロジェクトを選択
firebase deploy --only firestore   # ルールとインデックス
npm run build && firebase deploy --only hosting   # Web を公開する場合
```

Firebase コンソールでプランが **Spark（無料）** になっていることを確認してください。

Firebase コンソールで **Authentication → メール/パスワード** を有効にしてください。

### 3. iPhone / Apple Watch

[ios/README.md](ios/README.md) を参照（XcodeGen でプロジェクト生成 → `GoogleService-Info.plist` を配置 → 実機で実行）。

### 4. テスト

```bash
npm test             # 心拍判定・集計・招待コードのテスト
npm run test:rules   # Firestore ルールのテスト（Java と firebase-tools が必要）
```

---

## 💰 無料で運用する

Firebase の **Spark プラン**（支払い方法の登録不要）だけで動くように作っています。
Spark では無料枠を超えても課金されず、その日・その月はサービスが止まるだけです。

| 工夫 | 効果 |
| --- | --- |
| Cloud Functions を使わない | 有料の Blaze プランが不要 |
| 心拍を 1 時間ごとに 1 ドキュメントにまとめる | 24時間分の表示が 25 回程度の読み取りで済む |
| iPhone からの送信を 5 分おきにまとめる（異常値は即送信） | 書き込みは 1 人 1 日 約 300 回 |
| ライブ計測は正常値 60 秒・異常値 10 秒に 1 回まで | 計測し続けても 1 人 1 日 約 1,500 回 |
| 90 日より古いデータを自動削除 | 保存容量 1GiB の枠を超えない |

目安として、Firestore の無料枠（書き込み 2 万回/日・読み取り 5 万回/日）で、
普段使い（ライブ計測なし）なら数十人規模まで収まります。

---

## 👨‍👩‍👧 家族共有の使い方

1. 見守られる人がダッシュボードの「招待コードを発行」を押し、表示された 8 文字のコードを伝える
2. 見守る人が自分のアカウントでダッシュボードを開き、「家族の心拍を見る」にコードを入力
3. 見守る人の画面上部「表示中」で相手を選ぶと心拍が見られ、異常値はバナーと通知で届く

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
* [x] 💰 Firebase 無料プランに収まる設計
* [ ] 📲 iPhone へのプッシュ通知
* [ ] 🧪 E2E テスト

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
