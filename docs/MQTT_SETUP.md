# MQTT over WebSocket 設定ガイド（無料枠運用）

## 1. 推奨ブローカー（初期費用・月額0円）
- **HiveMQ Cloud Serverless（無料枠）** または **EMQX Cloud Serverless（無料枠）**
- 必須要件:
  - TLS暗号化（ESP32用: `mqtts://...:8883` / ブラウザ用: `wss://...:8884/mqtt`）
  - ユーザー名＋パスワード認証を有効化（匿名接続は禁止）

## 2. トピック設計
ブースごとに Firestore の `mqttTopicPrefix` と一致させます（例: `lucky-online/booths/booth-01`）。

| トピック | 方向 | 用途 | Retain |
| :--- | :--- | :--- | :--- |
| `{prefix}/cmd` | Web → ESP32 | 操作コマンド（CH1/CH2/CH3/STOP_ALL/RELAY_TEST/PING） | `false` |
| `{prefix}/status` | ESP32 → Web | オンライン状態・リレー状態・RSSI・LWTオフライン通知 | `true` |
| `{prefix}/ack` | ESP32 → Web | コマンド受信応答（実測RTT計測用） | `false` |

## 3. ACL（最小権限）の推奨設定
1. **ESP32用アカウント (`esp32_booth01`)**
   - Subscribe: `lucky-online/booths/booth-01/cmd`
   - Publish: `lucky-online/booths/booth-01/status`, `lucky-online/booths/booth-01/ack`
2. **管理者テスト用アカウント (`admin_ops`)**
   - Publish: `lucky-online/booths/+/cmd`
   - Subscribe: `lucky-online/booths/+/status`, `lucky-online/booths/+/ack`
3. **プレイヤー公開時のセキュリティ強化（強く推奨）**
   - 一般公開時はMQTTパスワードをプレイヤー端末に入力させず、**Cloudflare Workers（無料枠 10万req/日）** 等の軽量バックエンド経由で Firebase IDトークン＋ブース専有ロック（`currentPlayerId`）を検証した上でMQTTへ中継してください。

## 4. コマンドJSON形式
```json
{
  "boothId": "booth-01",
  "sessionId": "sess_1735000000_ab12cd",
  "uid": "firebase_uid",
  "cmd": "RIGHT_ON",
  "seq": 1,
  "ts": 1735000000000,
  "exp": 1735000001500,
  "maxMs": 5000
}
```
- `exp` を過ぎた遅延コマンド、および同一セッション内の重複・古い `seq` はESP32側で破棄されます。
- `STOP_ALL` のみ緊急安全のため `seq` / `exp` に関わらず即座に全リレーをOFFにします。
