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
├── Shared/                     iPhone と Watch で共通（閾値・メッセージ形式）
├── HealthShare/                iPhone アプリ
│   ├── HealthShareApp.swift    起動・Firebase 初期化
│   ├── AuthManager.swift       Firebase Authentication
│   ├── HealthKitManager.swift  ヘルスケアから心拍を取得（バックグラウンド対応）
│   ├── HeartRateUploader.swift Firestore への書き込み（1時間バケット）
│   ├── PhoneSessionManager.swift Watch からの受信
│   ├── MonitorStore.swift      全体の状態管理
│   └── Views.swift             画面
└── HealthShareWatch/           Apple Watch アプリ
    ├── WorkoutManager.swift    ライブ計測（HKWorkoutSession）
    ├── WatchSessionManager.swift iPhone への送信
    └── WatchContentView.swift  画面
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

## うまくいかないとき

- **Watch アプリがインストールされない**: Xcode で `HealthShare` ターゲット → Build Phases に
  「Embed Watch Content」があり `HealthShareWatch.app` が入っているか確認してください。
  ない場合は `+` → New Copy Files Phase で Destination を *Products Directory*、Subpath を
  `$(CONTENTS_FOLDER_PATH)/Watch` にして追加します。
- **心拍が届かない**: iPhone の「設定 → ヘルスケア → データアクセスとデバイス → HealthShare」で心拍数が許可されているか確認。
  ヘルスケアは iPhone がロック中だと読めないため、ロック解除後にまとめて送られます。
- **「書き込みが拒否されました」**: `firestore.rules` が未デプロイか、ログイン中のアカウントが違います。

## 補足

- Firestore の無料枠に収めるため、心拍は 1 時間ごとに 1 ドキュメント（`heartRateBuckets/{uid}_{yyyyMMddHH}`）にまとめ、`arrayUnion` で追記します。同じ計測は同じ値になるので二重登録されません。
- ヘルスケアからの送信は、正常値なら 5 分おきにまとめて 1 回。異常値が含まれていればすぐ送ります（「今すぐ同期」やアプリを開いたときも即送信）。
- ライブ計測の書き込みは、正常値 60 秒に 1 回、異常値や状態が変わったときは 10 秒に 1 回までに間引きます（Watch → iPhone は 5 秒おき）。
- 90 日より古いデータは 1 日 1 回自動で削除します。
- ライブ計測はワークアウトとして保存せず破棄するので、フィットネスアプリの記録には残りません。
- 閾値（40 / 50 / 100 / 150 bpm）は `Shared/HeartRateStatus.swift` と `web/src/heart-rate.js` で揃えています。
