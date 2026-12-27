# LUCKY ONLINE 実機導入・公開手順ガイド

## 1. 事前準備（すべて無料枠で開始可能）
1. **Firebase プロジェクト**: Authentication（Googleログイン）と Firestore を有効化し、`firestore.rules` を適用。
2. **MQTT ブローカー**: `docs/MQTT_SETUP.md` の手順で TLS + 認証付き Serverless ブローカーを作成。
3. **ESP32 & 8ch リレー**: `hardware/esp32_crane_firmware.ino` を Arduino IDE / PlatformIO で書き込み。
   - **重要**: 配線前に `RELAY_ACTIVE_LOW` がお使いのリレーモジュールに合っているか確認してください。
   - クレーンゲーム機本体は **FREE PLAY モード** に設定してください。
4. **Android スマートフォン（カメラ用）**: 電源ケーブル接続・画面スリープOFF（開発者向けオプションの「充電中に画面をスリープにしない」を推奨）。

## 2. アプリ初期設定（サンプルブースなし）
このアプリにはサンプルのブースや景品は埋め込まれていません。
1. 管理者アカウント（初回は `kkurengemu9@gmail.com`）で Google ログインします。
2. ヘッダーの **「管理者画面」** を開きます。
3. **「全体設定」** タブで、MQTT WebSocket URL（`wss://...`、パスワードは含めない）と STUN URL を保存します。
4. **「景品登録」** タブで景品を登録します。
5. **「ブース管理」** タブで実機ブース（例: `CRANE-01`, トピック `lucky-online/booths/booth-01`）を登録します。
6. **「リレーテスト」** タブで MQTT 認証情報を入力し、CH1（右）・CH2（奥）・CH3（下降）が実機と一致しているか確認します。
7. 動作確認が済んだらブースの **「稼働」** ボタンを押します。

## 3. Android カメラ配信の開始
1. Android の Chrome で本アプリの URL にアクセスし、ログインします。
2. マイページ → **「カメラ配信画面（Android用）」**（または `#/camera`）を開きます。
3. 対象ブースを選択し、低遅延のため **640×480 / 30fps（背面カメラ）** で **「WebRTC配信を開始」** を押します。

## 4. Cloudflare Pages への公開手順（0円）
1. GitHub リポジトリにこのプロジェクトをプッシュします。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git。
3. ビルド設定:
   - Framework preset: `Vite`
   - Build command: `npm run build`
   - Output directory: `dist`
4. 環境変数（非機密値のみ）:
   - `VITE_MQTT_BROKER_WSS_URL`（任意）
   - `VITE_MQTT_TOPIC_ROOT` = `lucky-online`
   - `VITE_STUN_URL` = `stun:stun.l.google.com:19302`
5. Firebase Console → Authentication → Settings → Authorized domains に Cloudflare Pages の `*.pages.dev` ドメインを追加します。

## 5. 無料枠で制限が出る場合の代替案
- **携帯回線（4G/5G）同士でWebRTC映像が繋がらない場合**:
  - Google無料STUNだけでは厳格な対称NATを越えられないケースがあります。有料契約は必須にせず、**Cloudflare Realtime / TURN 無料枠** または **Metered Open Relay 無料枠** のTURNサーバーURLを「全体設定 → WebRTC STUN/TURN URL」に追加してください。
- **Firestore無料枠上限を超えた場合**:
  - WebRTCシグナリングドキュメントのクリーンアップ頻度を上げるか、視聴者数が多い場合はCloudflare Workers Durable Objects等への移行を検討してください。
- **プレイ料金（コイン）を実マネー決済にする場合**:
  - 本構成はクライアント＋Firestoreセキュリティルールで検証しています。有償決済を導入する際は、不正防止のため決済Webhookとコイン付与処理をサーバー側（Cloudflare Workers / Firebase Cloud Functions）へ移行してください。
