# セキュリティ対策

HealthShare は Firebase の無料プラン（Spark）で動かすため、Cloud Functions を使いません。
サーバー側の防御はすべて **Firestore Security Rules**（`firestore.rules`）と **Firebase Authentication** が担います。
ルールの挙動は `tests/firestore.rules.test.js`（Emulator 上で実行、CI でも実行）で検証しています。

## アクセス制御（誰が何を読めるか）

| データ | 読める人 | 書ける人 |
|---|---|---|
| `heartRates` | 本人と、本人が招待した閲覧者 | 本人のみ作成（値を検証）。更新は誰も不可。削除は本人のみ |
| `invites` | コードを知っているログイン済みの人（1 件取得のみ）。一覧は発行者のみ | 発行者のみ作成・取り消し |
| `sharing` | 当事者（見せる人・見る人）のみ | 閲覧者が有効な招待コードを使ったときだけ作成。更新不可。どちらからでも削除 |
| `users` | 本人のみ | 本人のみ（項目と長さを検証） |
| `rateLimits` | 本人のみ | 本人のみ、サーバー時刻だけ。削除不可 |
| それ以外 | 誰も不可 | 誰も不可 |

- 未ログインでは何も読めません。
- **メールアドレスの確認が済んでいないアカウントは、心拍・招待・共有を一切読み書きできません**（ルールで `email_verified` を確認。自分のプロフィールの作成だけは可）。
- 絞り込みのない `heartRates` の一覧は取得できないため、全員分のデータを吸い出すことはできません。
- 共有は一方向です。見せている側が閲覧者の心拍を読めるようにはなりません。
- 共有を解除すると、その瞬間から相手は心拍を読めなくなります。

## 招待コード

- 8 文字（読み間違えやすい `I O 0 1` を除く 32 種の英数字。約 1 兆通り）で、24 時間で失効します。
- **使い捨て**：参加と同じバッチでコードを削除しないと共有を作れません（ルールで強制）。同じコードを複数人で使い回すことはできません。
- 共有ドキュメントの `ownerName` は招待コードに書かれた名前と一致しなければならず、閲覧者が相手の表示名を偽装できません。

## レート制限

| 操作 | どこで | 制限 |
|---|---|---|
| 招待コードの発行 | **サーバー（ルール）** | 1 人あたり 10 秒に 1 回 |
| 招待コードでの参加 | **サーバー（ルール）** | 1 人あたり 5 秒に 1 回 |
| ログイン・登録・確認メール・パスワード変更・再設定メール・退会 | Firebase Authentication（サーバー側で自動）＋ Web 画面 | Auth の不正試行ブロック（`too-many-requests`）に加え、画面側でも回数を制限 |

サーバー側の制限は `rateLimits/{uid}/actions/{操作}` に最終実行時刻（`request.time`）を記録し、
招待・参加のドキュメントと **同じバッチで更新しないと書き込めない** ようにして実現しています。
前回から一定時間たっていなければ時刻を更新できないので、ルールを迂回して連続実行することはできません。

心拍データの書き込みは、HealthKit から数百件まとめて送ることがあるため件数では制限せず、
値の範囲・時刻・項目をルールで検証しています（ID はサンプルの UUID なので二重登録もできません）。

## パスワード

- パスワード変更は Firebase Authentication の正式な手順（`reauthenticateWithCredential` で現在のパスワードを確認 → `updatePassword`）。
- パスワードを忘れたときは `sendPasswordResetEmail` の再設定メール。登録の有無が外から分からないよう、結果に関わらず同じ案内を出します。
- ログイン失敗時も「メールアドレスまたはパスワードが正しくありません」で統一し、アカウントの有無を推測させません。

## 退会・データ削除

- 退会時は、共有 → 招待 → 心拍 → プロフィールの順にブラウザから削除してから認証情報を消します。
- 心拍は 400 件ずつのバッチで、件数に上限なく削除します。通信エラーは間隔を空けて再試行し、権限エラーはすぐ止めます。
- 削除に時間がかかっても失敗しないよう、認証情報を消す直前にもう一度再認証します。
- 90 日より古い心拍は 1 日 1 回、最大 2,000 件ずつ削除します。残りがあれば次回に続きを消します。

## 端末に残る情報

- Web はオフラインでも表示できるよう心拍データをブラウザに保存しますが、**ログアウト時に削除**します（共用 PC 対策）。
- iPhone / Apple Watch アプリのログは `os.Logger` で出力し、ID やエラー内容は既定で伏せ字にしています。

## 依存パッケージ

- CI で `npm audit --omit=dev --audit-level=high` を実行し、既知の脆弱性があれば失敗します。
- Dependabot（`.github/dependabot.yml`）が毎週、npm と GitHub Actions の更新を確認して PR を作ります。

## Web（Firebase Hosting）

`firebase.json` で次のヘッダーを付けています。

- `Content-Security-Policy`：自サイトのスクリプトのみ実行可。接続先は Firebase（`*.googleapis.com` など）に限定。`frame-ancestors 'none'`
- `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`

画面の描画では `innerHTML` を使わず `textContent` で表示するため、他人の名前などに HTML が含まれていても実行されません。

## 秘密情報

- `.env`（Web の Firebase 設定）と `ios/HealthShare/GoogleService-Info.plist` は Git に入れません。
  これらの API キーは公開前提の識別子で、アクセス制御は上記のルールが行います。

ISMS（ISO/IEC 27001）の管理策ごとの評価は [isms-assessment.md](isms-assessment.md)、脆弱性の報告窓口は [SECURITY.md](../SECURITY.md)。

## まだ行っていない対策（必要に応じて）

- **Firebase App Check**：正規のアプリ・サイト以外からのアクセスを遮断できます（reCAPTCHA Enterprise / App Attest の設定が必要）。
- **Firebase コンソールでのメール列挙保護**：Authentication → 設定 →「メール列挙保護」を有効にしてください。
- **パスワードポリシー**：Authentication → 設定 → パスワードポリシーで、サーバー側でも長さ・文字種を強制できます。
