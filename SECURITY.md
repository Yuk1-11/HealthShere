# セキュリティポリシー

## 脆弱性の報告

HealthShare は家族の心拍という健康情報を扱います。脆弱性を見つけた場合は、**公開の Issue には書かず**、
GitHub の [Security → Report a vulnerability](https://github.com/Yuk1-11/HealthShere/security/advisories/new)
（非公開の脆弱性報告）からお知らせください。

報告には、再現手順・影響（誰の何のデータが読める／書ける など）・確認した環境を含めてください。

| 目安 | 内容 |
|---|---|
| 3 日以内 | 受け付けの連絡 |
| 14 日以内 | 影響の評価と対応方針の連絡 |
| 修正後 | 報告者と調整のうえで公開 |

## 対象

- Firestore Security Rules（`firestore.rules`）
- Web ダッシュボード（`web/`、https://healthshere-cadc5.web.app）
- iPhone / Apple Watch アプリ（`ios/`）

## インシデント発生時の対応

1. **封じ込め**: 問題のルール・機能を止める（`firestore.rules` を修正して `firebase deploy --only firestore`、必要なら Hosting を前の版に戻す: `firebase hosting:rollback`）
2. **影響の確認**: Firebase コンソールの Authentication・Firestore の使用状況、Google Cloud の監査ログで範囲を確認する
3. **連絡**: 影響を受けた利用者に、何が起きたか・何をすべきか（パスワード変更など）を伝える
4. **再発防止**: 原因をルールのテスト（`tests/firestore.rules.test.js`）に追加し、`Docs/isms-assessment.md` を更新する

## 対応しているバージョン

`main` ブランチの最新版のみ。
