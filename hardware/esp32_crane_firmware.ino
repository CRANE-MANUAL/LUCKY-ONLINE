/**
 * LUCKY ONLINE - ESP32 Crane Firmware (Plaintext EMQX Cloud Protocol)
 *
 * Simulation Mode: Real relays are NOT actuated during simulation.
 * Hardware safety logic (boot OFF, disconnect OFF, 300ms heartbeat timeout,
 * 10s max movement cutoff) is always active.
 *
 * Broker: s860092e.aka.ap-southeast-1.emqxsl.com (TLS port 8883)
 * Control topic : crane/001/control (Plaintext, QoS 0, Retain false)
 * Status topic  : crane/001/status  (Plaintext: ONLINE / OFFLINE / DROP_SENT_SIMULATION)
 *
 * Commands (Plaintext):
 * - START
 * - RIGHT_ON
 * - RIGHT_OFF
 * - BACK_ON
 * - BACK_OFF  (automatically executes drop simulation -> publishes DROP_SENT_SIMULATION)
 * - STOP      (emergency stop / reset to initial state)
 * - HEARTBEAT (must arrive within 300ms interval from START to BACK_OFF)
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>

// ============================================================
// LOCAL CONFIG (Fill locally; DO NOT commit real credentials!)
// ============================================================
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

const char* MQTT_HOST     = "s860092e.aka.ap-southeast-1.emqxsl.com";
const uint16_t MQTT_PORT  = 8883;
const char* MQTT_USER     = "YOUR_ESP32_MQTT_USERNAME";
const char* MQTT_PASS     = "YOUR_ESP32_MQTT_PASSWORD";

const char* TOPIC_CONTROL = "crane/001/control";
const char* TOPIC_STATUS  = "crane/001/status";

// Simulation mode flag: keep true while relays are disconnected
const bool SIMULATION_MODE = true;
const bool RELAY_ACTIVE_LOW = true;
const uint8_t RELAY_PINS[8] = {25, 26, 27, 32, 33, 14, 12, 13};

const unsigned long HEARTBEAT_TIMEOUT_MS = 300;
const unsigned long MAX_MOVE_MS          = 10000;
const unsigned long STATUS_INTERVAL_MS   = 5000;

WiFiClientSecure secureClient;
PubSubClient mqtt(secureClient);

enum PlayStage {
  STAGE_IDLE,
  STAGE_STARTED,
  STAGE_RIGHT,
  STAGE_AFTER_RIGHT,
  STAGE_BACK,
  STAGE_DROP_SENT
};

PlayStage stage = STAGE_IDLE;
unsigned long lastHeartbeatAt = 0;
unsigned long moveStartedAt   = 0;
unsigned long lastStatusAt    = 0;
unsigned long lastReconnectAt = 0;

void writeRelay(uint8_t idx, bool on) {
  if (idx >= 8) return;
  if (SIMULATION_MODE) {
    // Keep physical outputs OFF during simulation mode
    uint8_t offLevel = RELAY_ACTIVE_LOW ? HIGH : LOW;
    digitalWrite(RELAY_PINS[idx], offLevel);
    return;
  }
  uint8_t level = RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW);
  digitalWrite(RELAY_PINS[idx], level);
}

void allRelaysOff() {
  for (uint8_t i = 0; i < 8; i++) {
    writeRelay(i, false);
  }
}

void publishStatus(const char* text, bool retained = false) {
  if (!mqtt.connected()) return;
  mqtt.publish(TOPIC_STATUS, text, retained);
}

void resetToIdle(const char* reason) {
  allRelaysOff();
  stage = STAGE_IDLE;
  moveStartedAt = 0;
  Serial.printf("[RESET] %s\n", reason);
  publishStatus("ONLINE", true);
}

void handleCommand(char* topic, byte* payload, unsigned int length) {
  String cmd;
  cmd.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) {
    cmd += (char)payload[i];
  }
  cmd.trim();

  unsigned long now = millis();

  // STOP always takes immediate priority
  if (cmd == "STOP") {
    resetToIdle("STOP received");
    return;
  }

  if (cmd == "HEARTBEAT") {
    if (stage != STAGE_IDLE && stage != STAGE_DROP_SENT) {
      lastHeartbeatAt = now;
    }
    return;
  }

  if (cmd == "START" && stage == STAGE_IDLE) {
    allRelaysOff();
    stage = STAGE_STARTED;
    lastHeartbeatAt = now;
    Serial.println("[PLAY] START");
    return;
  }

  if (cmd == "RIGHT_ON" && stage == STAGE_STARTED) {
    stage = STAGE_RIGHT;
    moveStartedAt = now;
    lastHeartbeatAt = now;
    writeRelay(0, true); // CH1 Right
    Serial.println("[PLAY] RIGHT_ON");
    return;
  }

  if (cmd == "RIGHT_OFF" && stage == STAGE_RIGHT) {
    writeRelay(0, false);
    moveStartedAt = 0;
    stage = STAGE_AFTER_RIGHT;
    lastHeartbeatAt = now;
    Serial.println("[PLAY] RIGHT_OFF");
    return;
  }

  if (cmd == "BACK_ON" && stage == STAGE_AFTER_RIGHT) {
    stage = STAGE_BACK;
    moveStartedAt = now;
    lastHeartbeatAt = now;
    writeRelay(1, true); // CH2 Back
    Serial.println("[PLAY] BACK_ON");
    return;
  }

  if (cmd == "BACK_OFF" && stage == STAGE_BACK) {
    writeRelay(1, false);
    moveStartedAt = 0;
    stage = STAGE_DROP_SENT;
    Serial.println("[PLAY] BACK_OFF -> auto drop simulation");
    if (!SIMULATION_MODE) {
      writeRelay(2, true);
      delay(600);
      writeRelay(2, false);
    }
    publishStatus("DROP_SENT_SIMULATION", false);
    return;
  }
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(250);
  }
}

void connectMqtt() {
  if (mqtt.connected()) return;
  unsigned long now = millis();
  if (now - lastReconnectAt < 3000) return;
  lastReconnectAt = now;

  String clientId = "lucky_crane_001_" + String((uint32_t)ESP.getEfuseMac(), HEX);
  // Replace setInsecure() with setCACert(EMQX_ROOT_CA) for strict production TLS verification
  secureClient.setInsecure();

  if (mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASS, TOPIC_STATUS, 0, true, "OFFLINE")) {
    mqtt.subscribe(TOPIC_CONTROL, 0);
    publishStatus("ONLINE", true);
    lastStatusAt = now;
    Serial.println("[MQTT] Connected -> ONLINE");
  }
}

void setup() {
  // Always drive relays OFF at boot
  for (uint8_t i = 0; i < 8; i++) {
    pinMode(RELAY_PINS[i], OUTPUT);
    writeRelay(i, false);
  }

  Serial.begin(115200);
  connectWiFi();

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setKeepAlive(15);
  mqtt.setCallback(handleCommand);

  connectMqtt();
}

void loop() {
  unsigned long now = millis();

  // Safety 1: Heartbeat watchdog (300ms) during active play (START..BACK_OFF)
  if (stage == STAGE_STARTED || stage == STAGE_RIGHT || stage == STAGE_AFTER_RIGHT || stage == STAGE_BACK) {
    if (now - lastHeartbeatAt > HEARTBEAT_TIMEOUT_MS) {
      resetToIdle("HEARTBEAT timeout (>300ms)");
    }
  }

  // Safety 2: Max movement duration cutoff (10s)
  if (stage == STAGE_RIGHT && moveStartedAt > 0 && now - moveStartedAt >= MAX_MOVE_MS) {
    writeRelay(0, false);
    moveStartedAt = 0;
    stage = STAGE_AFTER_RIGHT;
    Serial.println("[SAFETY] RIGHT auto cutoff (10s)");
  }
  if (stage == STAGE_BACK && moveStartedAt > 0 && now - moveStartedAt >= MAX_MOVE_MS) {
    writeRelay(1, false);
    moveStartedAt = 0;
    stage = STAGE_DROP_SENT;
    Serial.println("[SAFETY] BACK auto cutoff (10s) -> DROP_SENT_SIMULATION");
    publishStatus("DROP_SENT_SIMULATION", false);
  }

  if (WiFi.status() != WL_CONNECTED) {
    resetToIdle("WiFi disconnected");
    connectWiFi();
    return;
  }

  if (!mqtt.connected()) {
    resetToIdle("MQTT disconnected");
    connectMqtt();
    return;
  }

  mqtt.loop();

  if (stage == STAGE_IDLE && now - lastStatusAt >= STATUS_INTERVAL_MS) {
    lastStatusAt = now;
    publishStatus("ONLINE", true);
  }
}
