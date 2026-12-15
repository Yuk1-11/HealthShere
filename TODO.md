# TODO

## 完了

- [x] Apple Watch → iPhone → Firestore への心拍送信（ヘルスケア常時同期 + ライブ計測）
- [x] Web ダッシュボードのリアルタイム表示・時間範囲切り替え
- [x] 異常心拍のアラート（バナー・ブラウザ通知）とデータ途絶の警告
- [x] 家族共有（招待コード）— Web と iPhone アプリの両方
- [x] Firestore セキュリティルールの統合・強化とテスト
- [x] ログイン・パスワード変更・退会の不具合修正
- [x] 不要フォルダ（vite-project / Dashboard / MarketingSite / 壊れたサブモジュール）の整理
- [x] 無料プラン（Spark）で動く構成に整理: Cloud Functions を削除し、退会時・90 日経過データの削除をクライアントで実施
- [x] 見守る人の iPhone への異常通知（ローカル通知 + バックグラウンド更新）
- [x] Issue / Pull Request テンプレート、GitHub Actions の CI
- [x] Firestore ルールのテストをローカルで実行して確認（13 件すべて成功）
- [x] iOS / watchOS アプリの実機向けビルド成功（Team: 7A38M26876 / com.WithU.HealthShere）
- [x] E2E テスト（Playwright + Firebase Emulator）: 登録 → メール確認 → ログイン → 心拍表示 → 招待コードで家族共有 → 解除
- [x] Apple Watch アプリで見守っている家族の最新心拍を表示（iPhone から applicationContext で転送）

- [x] セキュリティ強化: 招待コードの使い捨て・サーバー側レート制限（ルール）・名前の偽装防止・パスワード再設定・CSP などのヘッダー・大量データの削除・ルールテスト拡充
- [x] 構成の整理: 実験コード（web/experimental）と旧設計ドキュメントを削除し、README / Docs を現行構成に統一
- [x] iPhone アプリに心拍の履歴グラフ（自分・見守っている家族、1時間〜7日間・統計・注意/危険の記録）を追加
- [x] iPhone アプリのログイン画面にパスワード再設定を追加

- [x] Web / iPhone / Apple Watch のデザイン統一
- [x] パスワードの条件（Firebase のパスワードポリシーと同じ）を入力中に表示し、不足分を案内
- [x] CI に iPhone / Apple Watch アプリのビルドを追加

## 次にやること

- [ ] Apple Watch で「整合性を検証できませんでした」が出る件: iPhone の 設定 → 一般 → VPNとデバイス管理 で開発元を「信頼」し、Watch をネットにつないで開く（Xcode に Watch が表示されない問題も合わせて確認）
- [ ] 実機で新デザインのログイン後画面・家族共有（招待コードの使い捨て）を確認
- [ ] iPhone アプリからの退会（今は Web のみ）

- [ ] Firebase コンソールで「メール列挙保護」とパスワードポリシーを有効化
- [ ] Firebase App Check の導入を検討

- [ ] 実機（iPhone + Apple Watch）でビルド・動作確認し、必要なら project.yml を調整
