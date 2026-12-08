# HealthShare Architecture

## 概要

HealthShareはApple Watchの心拍数をリアルタイムで共有できるサービスです。  
ユーザーの心拍データをクラウドに送信し、Webダッシュボードや他のユーザーが確認できるようにします。

---

# コンポーネント説明

## Apple Watch App

役割

- 心拍数を取得
- iPhoneへデータ送信

使用技術

- WatchKit
- HealthKit
- WatchConnectivity

取得データ

- heartRate
- timestamp
- deviceId


---

## iPhone App

役割

- Apple Watchからデータ受信
- Firebaseへ送信
- 通知管理

使用技術

- Swift
- HealthKit
- Firebase SDK


---

## Firebase (Backend)

役割

- ユーザー管理
- 心拍データ保存
- リアルタイム共有
- セキュリティ管理

使用サービス

- Firebase Authentication
- Firestore Database
- Firebase Hosting


---

## Web Dashboard

役割

- 複数ユーザーの心拍を表示
- グラフ表示
- リアルタイム更新

使用技術

- HTML
- CSS
- JavaScript
- Chart.js
- Firebase SDK

---

# セキュリティ設計

- Firebase Authentication でユーザー認証（メール/パスワード、メール確認、再設定メール）
- Firestore Security Rules でアクセス制御・値の検証・レート制限・招待コードの使い捨て
- Cloud Functions は使わない（無料の Spark プランで動かすため）

詳細は [security.md](security.md)、データ構造は [data-model.md](data-model.md)。

---

# 将来拡張

- Apple Watch でのグラフ表示
- Firebase App Check（reCAPTCHA / App Attest）による不正クライアントの遮断
- iPhone アプリからの退会
