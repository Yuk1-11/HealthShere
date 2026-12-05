# TODO

## 完了

- [x] Apple Watch → iPhone → Firestore への心拍送信（ヘルスケア常時同期 + ライブ計測）
- [x] Web ダッシュボードのリアルタイム表示・時間範囲切り替え
- [x] 異常心拍のアラート（バナー・ブラウザ通知）とデータ途絶の警告
- [x] 家族共有（招待コード）
- [x] Firestore セキュリティルールの統合・強化とテスト
- [x] ログイン・パスワード変更・退会の不具合修正
- [x] Firebase 無料プラン（Spark）で動くように変更（1時間バケット・送信のまとめ・Functions 削除・90日で自動削除）
- [x] 不要フォルダ（vite-project / Dashboard / MarketingSite / 壊れたサブモジュール）の整理

## 次にやること

- [ ] 実機（iPhone + Apple Watch）でビルド・動作確認し、必要なら project.yml を調整
- [ ] `npm run test:rules` をローカルで実行して Firestore ルールを確認
- [ ] 異常値を見守る人の iPhone にプッシュ通知（Functions なしで実現する方法を検討）
- [ ] Firebase コンソールの「使用量」で 1 日の読み書き回数を確認する
- [ ] E2E テスト（Playwright + Firebase Emulator）
- [ ] Issue / Pull Request テンプレート
