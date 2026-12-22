<div align="center">

<img src="design/app-icon.svg" alt="" width="96" height="96">

# HealthShare

**Apple Watch の心拍を、離れて暮らす家族とやさしく見守る**

[![CI](https://github.com/Yuk1-11/HealthShere/actions/workflows/ci.yml/badge.svg)](https://github.com/Yuk1-11/HealthShere/actions/workflows/ci.yml)
![iOS 16+](https://img.shields.io/badge/iOS-16%2B-0f766e)
![watchOS 9+](https://img.shields.io/badge/watchOS-9%2B-0f766e)
![Firebase Spark](https://img.shields.io/badge/Firebase-無料プランで動作-ffca28)
[![License: MIT](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[Web ダッシュボード](https://healthshere-cadc5.web.app) ・ [iOS / watchOS アプリ](ios/README.md) ・ [セキュリティ](Docs/security.md)

</div>

---

## HealthShare とは

Apple Watch が計測した心拍数を iPhone から Firebase に送り、**招待した家族だけ**が Web や iPhone、Apple Watch で確認できるアプリです。
心拍が「注意」「危険」の範囲に入ったときや、30 分以上データが届かないときは、見守っている人に知らせます。

| 見守られる人 | 見守る人 |
|---|---|
| Apple Watch を着けて、iPhone アプリにログインしておくだけ。心拍は自動で送られる | 招待コードを入力すると、相手の最新の心拍・グラフ・履歴を見られ、異常時は通知が届く |

> [!IMPORTANT]
> HealthShare は医療機器ではありません。異常値の判定（下の表）はあくまで目安です。体調に異変を感じたら医療機関に相談してください。

| 状態 | 条件 |
|---|---|
| 🔴 危険 | 40 bpm 以下 または 150 bpm 以上 |
| 🟠 注意 | 50 bpm 以下 または 100 bpm 以上 |
| 🟢 正常 | それ以外 |

## 仕組み

```mermaid
flowchart LR
    W["⌚ Apple Watch<br/>心拍を計測"] -- "ヘルスケア同期（数分おき）<br/>ライブ計測（数秒おき）" --> P["📱 iPhone アプリ"]
    P -- 書き込み --> F[("☁️ Firebase<br/>Auth / Firestore")]
    F -- リアルタイム配信 --> D["🌐 Web ダッシュボード"]
    F -- リアルタイム配信 --> P2["📱 家族の iPhone"]
    P2 -- 最新の心拍 --> W2["⌚ 家族の Apple Watch"]
```

- **常時の送信**: Watch が普段計測している心拍がヘルスケアに同期され、iPhone がバックグラウンドで検知して送ります（操作不要・電池に優しい）。
- **ライブ計測**: Watch アプリで「ライブ計測」を始めると、ほぼリアルタイムで送ります（Firestore への書き込みは 1 分に 1 件）。
- **サーバーなし**: Cloud Functions を使わず、検証・アクセス制御・レート制限はすべて [Firestore Security Rules](firestore.rules) で行います。

## 主な機能

| | Apple Watch | iPhone | Web |
|---|:-:|:-:|:-:|
| 心拍の自動送信（ヘルスケア経由・バックグラウンド） | | ✅ | |
| ライブ計測 | ✅ | | |
| 自分と家族の最新の心拍・状態 | ✅ | ✅ | ✅ |
| 心拍のグラフ・統計・履歴（1 時間〜7 日間） | | ✅ | ✅ |
| 異常値・データ途絶の通知 | | ✅ ローカル通知 | ✅ ブラウザ通知 |
| 招待コードで家族共有（発行・参加・解除） | | ✅ | ✅ |
| アカウント登録・メール確認・プロフィール・退会 | | | ✅ |
| パスワード変更 / 再設定メール | | 再設定 | ✅ |
| CSV エクスポート | | | ✅ |
| ライト / ダークモード | ✅ | ✅ | ✅ |

90 日より古い心拍データは自動で削除されます。退会すると、心拍・共有・招待コードもすべて削除されます。

## はじめかた

### 必要なもの

| 用途 | 必要なもの |
|---|---|
| すべて | Firebase プロジェクト（無料の Spark プランで可）、[Firebase CLI](https://firebase.google.com/docs/cli)（`npm i -g firebase-tools`） |
| Web | Node.js 22 以上 |
| iPhone / Apple Watch | Mac、Xcode、[XcodeGen](https://github.com/yonaskolb/XcodeGen)（`brew install xcodegen`）、Apple Developer アカウント、iPhone と Apple Watch の実機 |
| テスト | Java 21 以上（Firebase Emulator 用） |

### 1. Firebase を用意する

1. [Firebase コンソール](https://console.firebase.google.com/)でプロジェクトを作り、**Authentication → メール/パスワード** と **Firestore** を有効にする。
2. ルールとインデックスをデプロイする。

```bash
git clone https://github.com/Yuk1-11/HealthShere.git
cd HealthShere
npm install
firebase login
firebase use --add                 # 自分のプロジェクトを選ぶ
firebase deploy --only firestore   # ルールとインデックス
```

> [!TIP]
> Authentication → 設定 で **メール列挙保護** と **パスワードポリシー**（8〜128 文字・大文字・小文字・数字・特殊文字）を有効にしておくと安全です。

### 2. Web ダッシュボードを動かす

```bash
cp .env.example .env   # Firebase の Web アプリ設定を記入（.env は Git に入りません）
npm run dev            # http://localhost:5173/
```

開発サーバーではダッシュボードに「🧪 テストデータ追加」ボタンが出るので、Apple Watch がなくても動作を確認できます。
公開するときは `firebase deploy --only hosting`（ビルドは自動で実行されます）。

### 3. iPhone / Apple Watch アプリを入れる

```bash
cd ios
# project.yml の DEVELOPMENT_TEAM と HS_BUNDLE_ID を自分のものに書き換える
xcodegen generate
open HealthShare.xcodeproj
```

Firebase に iOS アプリを追加して `GoogleService-Info.plist` を `ios/HealthShare/` に置き、iPhone をつないで ▶。Watch アプリも一緒に入ります。
詳しい手順は [ios/README.md](ios/README.md) を見てください。

> [!NOTE]
> アカウントの作成とメール確認は Web で行います。iPhone アプリはログインのみです。

### 4. 家族と共有する

1. **見守られる人**が「招待コードを発行」を押し、8 文字のコードを相手に伝える（24 時間有効・1 回だけ使える）
2. **見守る人**が自分のアカウントでログインし、「家族の心拍を見る」にコードを入力する
3. 以降は見守る人の画面に相手の心拍が表示され、異常値は通知で届く

発行・参加・解除は、Web と iPhone アプリのどちらからでもできます。共有はどちら側からでもすぐに解除できます。

## セキュリティとプライバシー

健康情報を扱うため、「**本人と、本人が招待した家族以外は読めない**」ことをサーバー側のルールで保証しています。

- メールアドレス確認済みのアカウントだけがデータにアクセスできる
- 心拍の記録は書き換え不可。削除できるのは本人だけ
- 招待コードは 24 時間・使い捨て。発行と参加はサーバー側でレート制限
- ログアウトするとブラウザ内のキャッシュを削除。アプリのログは伏せ字
- Web には CSP・HSTS などのセキュリティヘッダー。依存パッケージの脆弱性は CI と Dependabot でチェック

詳細は [Docs/security.md](Docs/security.md)、ISO/IEC 27001 の管理策ごとの評価は [Docs/isms-assessment.md](Docs/isms-assessment.md) にあります。
第三者にレビューを頼むときは [Docs/security-review-request.md](Docs/security-review-request.md)、実機での確認手順は [Docs/device-testing.md](Docs/device-testing.md) を使ってください。
脆弱性を見つけたときは、公開の Issue ではなく [SECURITY.md](SECURITY.md) の窓口から知らせてください。

## 無料プランで運用する

Firebase の **Spark プラン（無料）だけで動く**ように作っています。有料プランが必要な Cloud Functions と FCM は使わず、その役割をアプリとルールで担っています。

| 本来はサーバーでやること | HealthShare での代わり |
|---|---|
| 異常値のプッシュ通知 | iPhone アプリが Firestore を監視してローカル通知 / Web はブラウザ通知 |
| 入力値の検証・アクセス制御・レート制限 | Firestore Security Rules |
| 退会時・90 日経過データの削除 | 本人の Web / iPhone アプリが削除 |

無料枠の目安は 1 日あたり書き込み 2 万件・読み取り 5 万件・削除 2 万件です。
書き込みは間引いているので、普段は 1 人 1 日 **約 300 件**（正常な値は 5 分に 1 件、異常な値は 1 分に 1 件）、
ライブ計測を 1 日中続けても **約 1,440 件**（1 分に 1 件）です。ルールで 1 人 1 分に 1 件までに制限しているので、
改造したアプリから大量に書き込まれることもありません。上限を超えてもその日は止まるだけで、料金はかかりません。

### 異常心拍の判定と通知

1 回の計測値ではなく、**直近 30 分の記録の流れ** で判定します（iPhone と Web で同じ規則。
[web/src/alert-policy.js](web/src/alert-policy.js) と [ios/Shared/HeartRateAlertPolicy.swift](ios/Shared/HeartRateAlertPolicy.swift) を、
同じテストケース [tests/fixtures/alert-policy-cases.json](tests/fixtures/alert-policy-cases.json) で検証しています）。

| 状態 | 心拍数 | いつ通知するか |
|---|---|---|
| 危険 | 40 以下 / 150 以上 | 直近の値が危険なら **すぐ**。2 回以上続いた危険は、今は落ち着いていても通知 |
| 注意 | 50 以下 / 100 以上 | **10 分以上、または 3 回以上続いたとき**（一瞬の跳ねでは鳴らさない） |

- 計測エラーとみられる値（25 未満・230 超）と、正常な値に挟まれた 1 回だけの危険値は使いません。
- ヘルスケアが「運動中」と記録した高い心拍は、注意としては通知しません（危険は通知します）。
- 悪化したら（注意 → 危険）すぐ、同じ状態が続くときは 30 分おきに再通知し、正常に戻ったらそれも知らせます。
- iPhone の通知は、集中モード中は届かないことがあります（iPhone の集中モードの設定で HealthShare を許可すると届きます）。
  有料の Apple Developer Program に加入している場合は、`ios/project.yml` の即時通知の権限を有効にすると、危険の通知が集中モード中でも届くようになります。

> [!NOTE]
> iPhone の通知は、アプリを使用中か、iOS がアプリをバックグラウンドで起こしたとき（バックグラウンド更新や、自分の心拍の同期のついで）に届きます。アプリを上にスワイプして終了すると届きません。

## 開発

### テスト

```bash
npm test             # 心拍の判定・集計・招待コード・パスワード条件・ルールと資料の一致
npm run test:rules   # Firestore ルール（不正アクセス・権限外の閲覧・レート制限の迂回・大量書き込みなど）
npm run test:swift   # iOS の異常判定・書き込みの間引き（Web と共通のケース。macOS のみ）
npm run test:e2e     # 登録 → ログイン → 心拍表示 → 家族共有 → ログアウト（初回は npx playwright install chromium）
```

`test:rules` と `test:e2e` は Firebase Emulator 上で動くので、本番のデータには触れません。
Pull Request ごとに GitHub Actions が、これらのテスト・ビルド・脆弱性チェックと、iPhone / Apple Watch アプリのビルドを実行します。

### ディレクトリ構成

```text
HealthShare/
├── web/                 Web ダッシュボード（Vite + Chart.js）
│   ├── index.html       ログイン・登録・プロフィール
│   ├── dashboard.html   ダッシュボード・家族共有
│   └── src/             heart-rate.js（判定ロジック）・sharing.js（共有）・tokens.css（デザイントークン）など
├── ios/                 iPhone・Apple Watch アプリ（SwiftUI）
│   ├── HealthShare/     iPhone アプリ
│   ├── HealthShareWatch/ Apple Watch アプリ
│   ├── Shared/          共通の判定ロジック・データ形式・デザイントークン
│   └── project.yml      XcodeGen の設定（.xcodeproj はここから生成）
├── firestore.rules      Firestore Security Rules（サーバー側の検証はすべてここ）
├── tests/               単体テスト・ルールのテスト（Vitest）
├── e2e/                 E2E テスト（Playwright）
├── Docs/                設計・データモデル・セキュリティの資料
└── design/              アプリアイコンの原画
```

心拍の閾値は `ios/Shared/HeartRateStatus.swift` と `web/src/heart-rate.js`、色は `ios/Shared/Theme.swift` と `web/src/tokens.css` でそろえています。片方を変えたら、もう片方も変えてください。

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| Xcode で `Build input file cannot be found` | プロジェクトファイルが古くなっています。`cd ios && xcodegen generate` を実行し、Xcode で Clean Build Folder（⇧⌘K） |
| Apple Watch で「整合性を検証できませんでした」 | iPhone の 設定 → 一般 → VPNとデバイス管理 → デベロッパApp を「信頼」し、Watch をネットにつないで開き直す |
| 心拍が届かない | iPhone の 設定 → ヘルスケア → データアクセスとデバイス → HealthShare で心拍数を許可。ロック中は読めないので、ロック解除後にまとめて送られる |
| 招待・参加・書き込みが拒否される | メールアドレスが未確認か、アプリが古い可能性があります。メールのリンクを開いてから、アプリを入れ直してください |
| `npm run test:rules` で Java が見つからない | Java 21 以上を入れて PATH を通す（Homebrew なら `export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"`） |

## 今後の予定

- [ ] Firebase App Check（正規のアプリ以外からのアクセスを遮断）
- [ ] iPhone アプリからの退会

細かな作業は [TODO.md](TODO.md) にあります。

## コントリビュート

Issue と Pull Request を歓迎します。

1. ブランチを作って変更する
2. `npm test` / `npm run test:rules` / `npm run test:e2e` が通ることを確認する
3. Pull Request を送る（テンプレートに沿って変更内容と確認方法を書く）

## ライセンス

[MIT License](LICENSE)
