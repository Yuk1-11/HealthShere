# データモデル（現行）

> `firestore-design.md` の `shareRequests` / `shareGroups` は旧設計です。共有は下記の
> `invites` + `sharing`（招待コード方式）で実装しています。ルールは `firestore.rules` が正です。

## heartRates/{id}

| フィールド | 型 | 説明 |
|---|---|---|
| userId | string | 心拍の持ち主の UID |
| heartRate | number | bpm（20〜250） |
| timestamp | timestamp | 計測時刻 |
| source | string | `healthkit` / `apple_watch_live` / `apple_watch` / `iphone` / `manual` |
| status | string | `normal` / `warning` / `danger` |
| createdAt | timestamp | サーバー時刻 |

- ドキュメント ID: ヘルスケアのサンプル UUID（ライブ計測は `live-<UUID>`）。二重登録を防ぐため。
- 作成は本人のみ、更新は禁止、削除は本人のみ。
- 読み取りは本人と、`sharing/{閲覧者UID}_{本人UID}` がある閲覧者。
- 複合インデックス: `userId ASC, timestamp DESC`（`firestore.indexes.json`）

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
