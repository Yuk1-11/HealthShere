# データモデル（現行）

> 共有は `invites` + `sharing`（招待コード方式）で実装しています。ルールは `firestore.rules` が正で、
> そのテストは `tests/firestore.rules.test.js` です。セキュリティ対策の一覧は [security.md](security.md)。

## users/{uid}

| フィールド | 型 | 説明 |
|---|---|---|
| name | string | 表示名（50 文字以内） |
| email | string | メールアドレス |
| bio | string / null | 自己紹介（200 文字以内） |
| isEmailVerified | boolean | 表示用。**権限の判定には使わない**（ルールは認証トークンの `email_verified` を見る） |
| createdAt / lastLoginAt / updatedAt | string（ISO 8601） | 登録・最終ログイン・更新の日時 |

- 本人だけが読み書き・削除できる。登録直後に作るため、メール確認前でも本人の分は読み書きできる。
- 上記以外のフィールドは書けない。

## heartRates/{id}

| フィールド | 型 | 説明 |
|---|---|---|
| userId | string | 心拍の持ち主の UID |
| heartRate | number | bpm（20〜250） |
| timestamp | timestamp | 計測時刻 |
| source | string | `healthkit` / `apple_watch_live` / `apple_watch` / `iphone` / `manual` |
| status | string | `normal` / `warning` / `danger` |
| createdAt | timestamp | サーバー時刻 |
| motionContext | string（任意） | ヘルスケアの運動状態 `sedentary` / `active`。運動中の高い心拍を「注意」で通知しないために使う |

- ドキュメント ID: `{UID}_{分の通し番号}`（分の通し番号 = `floor(timestamp のミリ秒 / 60000)`）。**ルールで強制**。
  同じ ID は二度作れない（更新禁止）ので、1 人あたり 1 分に 1 件までしか書けない。
  計算は `web/src/heart-rate.js` の `heartRateDocId` と iOS の `HeartRateSampling.documentId`。
  （以前の記録は UUID の ID のまま残っているが、読み取り・削除はそのままできる）
- timestamp は「2 日前〜5 分後」の範囲のみ（過去の分を使った大量書き込みを防ぐ）。iPhone アプリも 2 日より古い心拍は送らない。
- 作成は本人のみ、更新は禁止、削除は本人のみ。
- 読み取りは本人と、`sharing/{閲覧者UID}_{本人UID}` がある閲覧者。
- 複合インデックス: `userId ASC, timestamp DESC`（`firestore.indexes.json`）
- **保存期間は 90 日**。それより古いデータは本人の iPhone アプリ / Web ダッシュボードが 1 日 1 回削除する
  （無料プランで動かすため Cloud Functions は使わない）。

## invites/{code}

招待コード（8 文字、`I O 0 1` を除く英数字）。所有者が発行し、24 時間有効
（ルールは端末の時計のずれを見込んで 25 時間以内の期限を許す）。

| フィールド | 型 |
|---|---|
| ownerId | string |
| ownerName | string |
| createdAt | timestamp |
| expiresAt | timestamp（25 時間以内） |

- コードを知っている人は 1 件だけ取得できる（一覧は所有者のみ）。
- **使い捨て**：参加者が共有を作るとき、同じバッチでこのドキュメントを削除する（ルールで強制）。
- 作成時は同じバッチで `rateLimits/{uid}/actions/invite` を更新する必要がある（10 秒に 1 回まで）。

## sharing/{viewerId}_{ownerId}

| フィールド | 型 |
|---|---|
| ownerId / ownerName | 心拍を見せる人 |
| viewerId / viewerName | 見守る人 |
| inviteCode | 使った招待コード |
| createdAt | timestamp |

- 閲覧者が、期限内で所有者・名前が一致する招待コードを持っているときだけ作成できる。
- 作成と同じバッチで、招待コードの削除と `rateLimits/{uid}/actions/join` の更新（5 秒に 1 回まで）が必要。
- 閲覧者は、自分の分（`{自分のUID}_…`）なら存在しなくても取得を試せる（「すでに見守っています」の判定用）。
- 所有者・閲覧者のどちらからでも削除（共有解除）できる。更新は禁止。

## rateLimits/{uid}/actions/{invite|join}

| フィールド | 型 | 説明 |
|---|---|---|
| at | timestamp | 最後に実行したサーバー時刻（`request.time` と一致必須） |

- Cloud Functions を使わずにサーバー側で連続実行を止めるための記録。本人のみ読み書きでき、削除は不可。
- 前回から `invite` は 10 秒、`join` は 5 秒たたないと更新できない。

## 異常値の閾値

| 状態 | 条件 |
|---|---|
| 危険 | ≤ 40 bpm または ≥ 150 bpm |
| 注意 | ≤ 50 bpm または ≥ 100 bpm |
| 正常 | それ以外 |

Web ダッシュボードと iPhone アプリは、30 分以上データが届かない場合も警告を表示します。

## 退会時のデータ削除

Web の退会処理が、認証情報を消す前に次をブラウザから削除します（`web/src/data-cleanup.js`）。
400 件ずつのバッチで、件数が何万件あっても順に消し、通信エラーは間隔を空けて再試行します。
削除に時間がかかっても失敗しないよう、認証情報を消す直前にもう一度パスワードで再認証します。

- 自分の `heartRates`
- 自分が発行した `invites`
- 自分が関わる `sharing`（見せている・見ている の両方）
- `users/{uid}`

`rateLimits/{uid}` は時刻だけのドキュメントなので残ります（削除を許すと制限を回避できるため）。
