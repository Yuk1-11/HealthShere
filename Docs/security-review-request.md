# セキュリティレビューの依頼書

第三者（外部の診断者・知人のエンジニアなど）にレビューを頼むときに、そのまま渡せる資料です。
依頼する側は「対象のコミット」と「連絡先」を埋めてから渡してください。

## 1. 概要

| | |
|---|---|
| サービス | HealthShare — Apple Watch の心拍を家族と共有し、異常時に通知する |
| 扱う情報 | 心拍数（健康情報・要配慮）、メールアドレス、表示名 |
| 構成 | Firebase（Authentication / Firestore / Hosting）。**サーバーのコードはなく**、権限はすべて `firestore.rules` |
| クライアント | Web（Vite・素の JavaScript）、iPhone / Apple Watch（SwiftUI） |
| 対象のコミット | （例: `main` の `abc1234`） |
| 連絡先 | （記入） |
| 期間の目安 | 1〜2 日 |

## 2. 見てほしいところ（優先順）

1. **`firestore.rules`** — 本人と、招待した家族以外が心拍を読めないこと。特に
   - 共有（`sharing`）の作成条件と、招待コード（`invites`）の使い捨ての仕組み（同じバッチでの削除を `existsAfter` で強制）
   - `rateLimits` を使ったレート制限（同じバッチで `request.time` を記録させる方式）に抜け道がないか
   - メール未確認アカウント（`email_verified`）の扱い
   - 心拍の大量書き込み対策（ドキュメント ID を `{UID}_{分}` に固定・時刻の範囲）
2. **招待コード** — 8 文字・32 種（約 1 兆通り）・24 時間有効。総当たりや列挙が現実的か（`invites` の `get` はメール確認済みなら誰でも可）
3. **認証まわり**（`web/src/app.js`）— パスワード変更・再設定・退会の手順、アカウントの有無が推測できないか
4. **Web の XSS・ヘッダー** — `firebase.json` の CSP、他人の表示名の描画（`textContent`）
5. **iOS アプリ** — 端末に残るデータ（UserDefaults・ログ）、Watch との通信内容

## 3. すでに確認していること

- ルールのテスト: `tests/firestore.rules.test.js`（不正アクセス・権限外の閲覧・招待コードの再利用・同時使用・メール未確認・レート制限の迂回・大量書き込み）
- E2E テスト: `e2e/`（登録 → メール確認 → 共有 → 使用済みコードの拒否 → 異常通知 → ログアウト時のキャッシュ削除）
- ルールと資料の一致: `tests/docs-consistency.test.js`
- 自己診断: [isms-assessment.md](isms-assessment.md)（ISO/IEC 27001 の管理策ごと）、対策の一覧: [security.md](security.md)
- 既知の未対策: App Check なし、Firebase の無料プランのためサーバー側の処理（Cloud Functions）なし

## 4. 環境の作り方（本番には触れずに試せます）

```bash
npm ci
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"   # Java 25 以上
npm run test:rules        # Emulator 上でルールを試す
npm run test:e2e          # Emulator 上で画面ごと試す
firebase emulators:start --project demo-healthshare --only auth,firestore   # 手で試す場合
```

本番環境（`healthshere-cadc5`）への攻撃的な試験は行わないでください。必要な場合は事前に相談してください。

## 5. 対象外

- Firebase / Google Cloud・Apple のプラットフォーム自体の脆弱性
- サービス妨害（大量アクセスで無料枠を使い切らせるなど）の実行
- ソーシャルエンジニアリング

## 6. 報告のしかた

- 見つけた問題ごとに「再現手順・影響・重大度（高 / 中 / 低）・直し方の案」を書いてください。
- 公開の Issue には書かず、[SECURITY.md](../SECURITY.md) の窓口（GitHub の非公開の脆弱性報告）か、上の連絡先に送ってください。
- 受け取った指摘は [isms-assessment.md](isms-assessment.md) の「診断結果の概要」に追記し、ルールのテストを足してから直します。

## 7. レビューの記録

| 日付 | レビュー担当 | 対象のコミット | 指摘の件数（高 / 中 / 低） | 対応状況 |
|---|---|---|---|---|
| | | | | |
