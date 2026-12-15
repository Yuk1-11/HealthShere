# HealthShare iOS / watchOS アプリ

Apple Watch の心拍数を iPhone 経由で Firestore に送るアプリです。

```
Apple Watch ──(ヘルスケア同期: 数分おき)──▶ iPhone ─▶ Firestore ─▶ Web ダッシュボード
Apple Watch ──(ライブ計測: 5秒おき / WatchConnectivity)──▶ iPhone ─┘
```

| 経路 | 仕組み | 特徴 |
|---|---|---|
| 常時（おすすめ） | Watch が普段計測している心拍がヘルスケアに同期され、iPhone が `HKObserverQuery` で検知して送信 | 操作不要・電池に優しい。数分〜十数分の遅れあり |
| ライブ計測 | Watch アプリで「ライブ計測」を開始 → ワークアウトセッションで連続計測し iPhone に送信 | ほぼリアルタイム。電池を多く使う |

## 構成

```
ios/
├── project.yml                 XcodeGen 設定（.xcodeproj はここから生成）
├── Shared/                     iPhone と Watch で共通（閾値・メッセージ形式・家族の心拍）
├── HealthShare/                iPhone アプリ
│   ├── HealthShareApp.swift    起動・Firebase 初期化
│   ├── AuthManager.swift       Firebase Authentication
│   ├── HealthKitManager.swift  ヘルスケアから心拍を取得（バックグラウンド対応）
│   ├── HeartRateUploader.swift Firestore への書き込み
│   ├── PhoneSessionManager.swift Watch からの受信
│   ├── MonitorStore.swift      全体の状態管理
│   ├── FamilyStore.swift       家族共有（招待コード・見守り）
│   ├── AlertNotifier.swift     異常値のローカル通知
│   ├── BackgroundWork.swift    バックグラウンド更新・90日より古いデータの削除
│   ├── InviteCode.swift        招待コードの生成・検証
│   ├── HistoryStore.swift      心拍履歴の購読（自分・家族）
│   ├── HeartRateHistory.swift  期間・統計・間引きの計算
│   ├── HeartRateHistoryView.swift 画面（履歴グラフ・統計・注意/危険の記録）
│   ├── Views.swift             画面（ログイン・パスワード再設定・自分タブ）
│   └── FamilyView.swift        画面（家族タブ）
└── HealthShareWatch/           Apple Watch アプリ
    ├── WorkoutManager.swift    ライブ計測（HKWorkoutSession）
    ├── WatchSessionManager.swift iPhone への送信・家族の心拍の受信
    └── WatchContentView.swift  画面（自分のライブ計測・家族の最新心拍）
```

## セットアップ

必要なもの: Mac、Xcode 15 以降、Apple Developer アカウント（HealthKit を実機で使うため）、iPhone と Apple Watch の実機。

1. **XcodeGen をインストールしてプロジェクトを生成**
   ```bash
   brew install xcodegen
   cd ios
   # project.yml の DEVELOPMENT_TEAM と HS_BUNDLE_ID を自分のものに書き換える
   xcodegen generate
   open HealthShare.xcodeproj
   ```
2. **Firebase に iOS アプリを追加**
   Firebase コンソール → プロジェクトの設定 → アプリを追加 → iOS。
   バンドル ID は `HS_BUNDLE_ID` と同じ値にします。
   ダウンロードした `GoogleService-Info.plist` を `ios/HealthShare/` に置き、もう一度 `xcodegen generate`。
   （このファイルは `.gitignore` 済みです）
3. **Firestore ルールをデプロイ**（リポジトリ直下で）
   ```bash
   firebase deploy --only firestore
   ```
4. iPhone をつないで `HealthShare` スキームを実行。Watch アプリも一緒にインストールされます。
5. アプリで Web 版と同じアカウントでログイン →「ヘルスケアへのアクセスを許可」。

> アカウント作成とメール認証は Web 版で行ってください（iOS アプリはログインのみ）。

## 心拍の履歴とグラフ

- 「自分」タブの **心拍の履歴とグラフ**、または「家族」タブで見守っている人をタップすると開きます
- 期間は 1時間 / 6時間 / 24時間 / 7日間（Web と同じ）。選んだ期間は次回も保たれます
- 平均・最高・最低・記録数と、「注意」「危険」になった記録の一覧を表示します
- 新しい心拍が届くとグラフも自動で更新されます

## パスワードを忘れたとき

ログイン画面の **パスワードをお忘れの方** から再設定メールを送れます（Web 版と同じく、登録の有無は表示しません）。

## 家族タブ（見守り）

- **招待コードを発行**: 自分の心拍を見せたい人がコードを発行し、相手に伝える（24 時間有効、共有ボタンで送れる）
- **家族の心拍を見る**: もらったコードを入力すると、その人の最新の心拍が一覧に出る
- **通知**: 見守っている人の心拍が「注意」「危険」になると iPhone に通知が届く
- 共有の解除は行を左にスワイプ

### 通知の仕組みと制限（無料で動かすため）

プッシュ通知（FCM）は Cloud Functions が必要で、Firebase の有料プランになるため使っていません。
代わりにアプリ自身が Firestore を監視して**ローカル通知**を出します。

| 状態 | 通知 |
|---|---|
| アプリを開いている / 直前まで使っていた | すぐ届く |
| バックグラウンド | iOS がバックグラウンド更新を許したときに確認（おおむね 15 分以上の間隔、保証なし） |
| アプリを上にスワイプして終了 | 届かない |

確実に気づきたい場合は、Web ダッシュボードをパソコンで開いたままにする（ブラウザ通知）ことも併用してください。
「設定 → 一般 → Appのバックグラウンド更新」がオンになっている必要があります。

## うまくいかないとき

- **Watch アプリがインストールされない**: Xcode で `HealthShare` ターゲット → Build Phases に
  「Embed Watch Content」があり `HealthShareWatch.app` が入っているか確認してください。
  ない場合は `+` → New Copy Files Phase で Destination を *Products Directory*、Subpath を
  `$(CONTENTS_FOLDER_PATH)/Watch` にして追加します。
- **心拍が届かない**: iPhone の「設定 → ヘルスケア → データアクセスとデバイス → HealthShare」で心拍数が許可されているか確認。
  ヘルスケアは iPhone がロック中だと読めないため、ロック解除後にまとめて送られます。
- **「書き込みが拒否されました」**: `firestore.rules` が未デプロイか、ログイン中のアカウントが違います。

## 補足

- 同じ心拍が二重に登録されないよう、Firestore のドキュメント ID にヘルスケアのサンプル UUID を使っています。
- ライブ計測はワークアウトとして保存せず破棄するので、フィットネスアプリの記録には残りません。
- 閾値（40 / 50 / 100 / 150 bpm）は `Shared/HeartRateStatus.swift` と `web/src/heart-rate.js` で揃えています。
