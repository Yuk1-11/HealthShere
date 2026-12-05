# データモデル（現行）

> `firestore-design.md` の内容（`heartRates`・`shareRequests` / `shareGroups` など）は旧設計です。共有は下記の
> `invites` + `sharing`（招待コード方式）で実装しています。ルールは `firestore.rules` が正です。

## heartRateBuckets/{userId}_{yyyyMMddHH}

1 時間分（UTC）の心拍を 1 ドキュメントにまとめます。1 件ずつ保存するより書き込み・読み取りの回数が
大幅に減り、Firebase の無料プラン（Spark）の枠に収まります。

| フィールド | 型 | 説明 |
|---|---|---|
| userId | string | 心拍の持ち主の UID |
| hourStart | timestamp | その 1 時間の開始時刻（UTC） |
| readings | array | `{ t: ミリ秒, bpm: number, src: string }` の配列（最大 720 件） |
| updatedAt | timestamp | サーバー時刻 |

- `src`: `healthkit` / `apple_watch_live` / `manual`
- 追記は `arrayUnion` で行う。同じ計測は同じ値になるので二重登録されない。
- 作成・追記は本人のみ（件数を減らす更新・hourStart の変更は不可）。削除は本人のみ。
- 読み取りは本人と、`sharing/{閲覧者UID}_{本人UID}` がある閲覧者。
- 90 日より古いバケットは、iPhone アプリと Web ダッシュボードが 1 日 1 回削除する。
- 複合インデックス: `userId ASC, hourStart DESC`（`firestore.indexes.json`）

## invites/{code}

招待コード（8 文字、`I O 0 1` を除く英数字）。所有者が発行し、24 時間有効。

| フィールド | 型 |
|---|---|
| ownerId | string |
| ownerName | string |
| createdAt | timestamp |
| expiresAt | timestamp（25 時間以内） |

- コードを知っている人は 1 件だけ取得できる（一覧は所有者のみ）。

## sharing/{viewerId}_{ownerId}

| フィールド | 型 |
|---|---|
| ownerId / ownerName | 心拍を見せる人 |
| viewerId / viewerName | 見守る人 |
| inviteCode | 使った招待コード |
| createdAt | timestamp |

- 閲覧者が、期限内で所有者が一致する招待コードを持っているときだけ作成できる。
- 所有者・閲覧者のどちらからでも削除（共有解除）できる。更新は禁止。

## 異常値の閾値

| 状態 | 条件 |
|---|---|
| 危険 | ≤ 40 bpm または ≥ 150 bpm |
| 注意 | ≤ 50 bpm または ≥ 100 bpm |
| 正常 | それ以外 |

Web ダッシュボードは、30 分以上データが届かない場合も警告を表示します。
