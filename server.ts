import 'dotenv/config';
import crypto from 'crypto';
import express, { Request, Response } from 'express';
import fs from 'fs';
import mqtt, { MqttClient } from 'mqtt';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load non-secret Firebase project metadata
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
  firestoreDatabaseId: string;
};

// Initialize Firebase Admin with projectId ONLY (no IAM required for verifyIdToken)
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const BOOTSTRAP_ADMIN_EMAIL = 'kkurengemu9@gmail.com';

// ============================================================
// SERVER-SIDE MQTT CONFIGURATION (Credentials ONLY from env!)
// ============================================================
const MQTT_HOST = (process.env.MQTT_HOST || 's860092e.aka.ap-southeast-1.emqxsl.com').trim();
const MQTT_WSS_PORT = Number((process.env.MQTT_WSS_PORT || '8084').trim());
const MQTT_WSS_PATH = (process.env.MQTT_WSS_PATH || '/mqtt').trim();
const MQTT_CONTROL_TOPIC = (process.env.MQTT_CONTROL_TOPIC || 'crane/001/control').trim();
const MQTT_STATUS_TOPIC = (process.env.MQTT_STATUS_TOPIC || 'crane/001/status').trim();
const MQTT_USERNAME = (process.env.MQTT_USERNAME || '').trim();
const MQTT_PASSWORD = (process.env.MQTT_PASSWORD || '').trim();
const MQTT_URL = `wss://${MQTT_HOST}:${MQTT_WSS_PORT}${MQTT_WSS_PATH.startsWith('/') ? MQTT_WSS_PATH : `/${MQTT_WSS_PATH}`}`;

const CREDENTIALS_CONFIGURED = Boolean(MQTT_USERNAME && MQTT_PASSWORD);
const usedTxIds = new Set<string>();

// ============================================================
// SERVER-SIDE WEBRTC ICE CONFIGURATION (Optional TURN via env!)
// ============================================================
interface ServerIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const DEFAULT_STUN_URL = 'stun:stun.l.google.com:19302';

function buildIceServers(extraStunText?: string): ServerIceServer[] {
  const servers: ServerIceServer[] = [];
  const rawStun = (process.env.STUN_URLS || DEFAULT_STUN_URL).trim();
  const stunUrls = rawStun
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.startsWith('stun:'));
  if (stunUrls.length > 0) {
    servers.push({ urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls });
  } else {
    servers.push({ urls: DEFAULT_STUN_URL });
  }

  if (extraStunText && extraStunText.trim()) {
    const extraUrls = extraStunText
      .split(',')
      .map((u) => u.trim())
      .filter((u) => u.startsWith('stun:') || u.startsWith('turn:') || u.startsWith('turns:'));
    for (const url of extraUrls) {
      if (!stunUrls.includes(url)) {
        servers.push({ urls: url });
      }
    }
  }

  // TURN is strictly optional: omit TURN completely when TURN_URLS is unset/empty
  const rawTurn = (process.env.TURN_URLS || '').trim();
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();
  if (rawTurn && turnUsername && turnCredential) {
    const turnUrls = rawTurn
      .split(',')
      .map((u) => u.trim())
      .filter((u) => u.startsWith('turn:') || u.startsWith('turns:'));
    if (turnUrls.length > 0) {
      servers.push({
        urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
        username: turnUsername,
        credential: turnCredential,
      });
    }
  }

  return servers;
}

// Cloudflare Realtime TURN: generate short-lived ICE credentials on the server.
// Keep TURN_KEY_API_TOKEN in Render Environment (never in the frontend).
async function getCloudflareIceServers(extraStunText?: string): Promise<ServerIceServer[]> {
  const keyId = (process.env.TURN_KEY_ID || '').trim();
  const keySecret = (process.env.TURN_KEY_API_TOKEN || '').trim();

  // Preserve existing STUN / legacy TURN configuration if Cloudflare is not set up.
  if (!keyId || !keySecret) {
    return buildIceServers(extraStunText);
  }

  // With Cloudflare configured, do not fall back to an exhausted legacy TURN service.
  const stunOnly = buildIceServers(extraStunText).filter((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.length > 0 && urls.every((url) => url.startsWith('stun:') || url.startsWith('stuns:'));
  });

  const rawTtl = Number(process.env.TURN_CREDENTIAL_TTL_SECONDS || '86400');
  const ttl = Number.isFinite(rawTtl) ? Math.min(172800, Math.max(60, Math.floor(rawTtl))) : 86400;

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${keySecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
        signal: AbortSignal.timeout(10000),
      }
    );

    if (!response.ok) {
      console.warn(`Cloudflare TURN credential request failed (HTTP ${response.status})`);
      return stunOnly;
    }

    const data = (await response.json()) as { iceServers?: ServerIceServer[] };
    if (!Array.isArray(data.iceServers)) {
      console.warn('Cloudflare TURN returned an invalid ICE configuration');
      return stunOnly;
    }

    const validServers = data.iceServers.filter((server) => {
      if (!server || typeof server !== 'object') return false;
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      if (!urls.length || !urls.every((url) => typeof url === 'string' && /^(stun|stuns|turn|turns):/.test(url))) return false;
      const hasTurn = urls.some((url) => /^turns?:/.test(url));
      return !hasTurn || (typeof server.username === 'string' && Boolean(server.username) &&
        typeof server.credential === 'string' && Boolean(server.credential));
    });

    const usableTurn = validServers.some((server) => {
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some((url) => /^turns?:/.test(url));
    });
    if (!usableTurn) {
      console.warn('Cloudflare TURN returned no usable TURN credentials');
      return stunOnly;
    }

    // Keep any configured STUN servers, but send only short-lived TURN credentials.
    return [...stunOnly, ...validServers];
  } catch {
    // Do not log sensitive keys or credentials. Existing STUN/JPEG fallback stays available.
    console.warn('Cloudflare TURN credential request unavailable');
    return stunOnly;
  }
}

const WEBRTC_TICKET_TTL_MS = 30_000;
const WEBRTC_PUBLISHER_TIMEOUT_MS = 25_000;

interface WebRtcTicket {
  uid: string;
  boothId: string;
  role: 'publisher' | 'viewer';
  clientKey: string;
  expiresAt: number;
}

interface WebRtcStreamClient {
  uid: string;
  clientKey: string;
  res: Response;
  lastSeenAt: number;
}

interface RelayFrame {
  base64: string;
  ts: number;
  seq: number;
}

interface WebRtcBoothRoom {
  boothId: string;
  publisher: WebRtcStreamClient | null;
  viewers: Map<string, WebRtcStreamClient>;
  relayViewers: Set<string>;
  latestFrame: RelayFrame | null;
  frameSeq: number;
  lastPublisherSeenAt: number | null;
}

const webrtcTickets = new Map<string, WebRtcTicket>();
const webrtcRooms = new Map<string, WebRtcBoothRoom>();

const MAX_VIEWERS_PER_BOOTH = 15;
const GUEST_JUDGMENT_TTL_MS = 30 * 60 * 1000;

interface GuestJudgmentRecord {
  id: string;
  uid: string;
  displayName: string;
  boothId: string;
  boothCode: string;
  boothName: string;
  prizeId?: string;
  prizeName: string;
  sessionId: string;
  costCoins: number;
  rewardPoints: number;
  assistTriggered?: boolean;
  assistMode?: 'guaranteed_win' | 'staff_move';
  status: 'pending' | 'won' | 'lost' | 'refunded';
  createdAtMs: number;
  expiresAtMs: number;
}

interface GuestPendingAward {
  id: string;
  type: 'win' | 'refund' | 'assist_reset';
  sessionId?: string;
  boothId?: string;
  prizeId?: string;
  points?: number;
  refundCoins?: number;
  isFirstWinner2027?: boolean;
  rewardItem?: {
    itemId: string;
    name: string;
    imageUrl?: string;
    effectId: string;
    effectKind: string;
    effectValue: number;
    rarity: 'common' | 'rare' | 'sr' | 'ssr';
    description?: string;
    targetBoothIds?: string[];
  };
  rewardCharacter?: {
    characterId: string;
    name: string;
    series?: string;
    imageUrl?: string;
    rarity: 'common' | 'rare' | 'sr' | 'ssr';
    description?: string;
  };
  expiresAtMs: number;
}

interface AssistAlertRecord {
  id: string;
  boothId: string;
  boothCode: string;
  boothName: string;
  prizeId?: string;
  prizeName: string;
  uid: string;
  displayName: string;
  isGuest: boolean;
  assistMode: 'guaranteed_win' | 'staff_move';
  assistCount: number;
  assistTargetCount: number;
  status: 'pending' | 'done';
  createdAtMs: number;
  expiresAtMs: number;
}

interface BoothChatMessageRecord {
  id: string;
  boothId: string;
  senderId: string;
  displayName: string;
  text: string;
  isBroadcaster?: boolean;
  createdAtMs: number;
}

interface AssistExclusiveLockRecord {
  boothId: string;
  prizeId?: string;
  uid: string;
  displayName: string;
  isGuest: boolean;
  assistMode: 'guaranteed_win' | 'staff_move';
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

interface BoothSupportNoticeRecord {
  id: string;
  boothId: string;
  uid: string;
  displayName: string;
  type: 'reset_position' | 'malfunction' | 'win_judgment';
  createdAtMs: number;
  expiresAtMs: number;
}

const BOOTH_CHAT_MAX_MESSAGES = 80;
const BOOTH_CHAT_TTL_MS = 3 * 60 * 1000;
const BOOTH_CHAT_COOLDOWN_MS = 800;
const ASSIST_ALERT_TTL_MS = 15 * 60 * 1000;
const ASSIST_LOCK_TTL_MS = 2 * 60 * 60 * 1000;
const SUPPORT_NOTICE_TTL_MS = 5 * 60 * 1000;
const SUPPORT_NOTICE_MAX_PER_BOOTH = 10;

const guestJudgments = new Map<string, GuestJudgmentRecord>();
const guestPendingAwards = new Map<string, GuestPendingAward[]>();
const assistAlerts = new Map<string, AssistAlertRecord>();
const assistExclusiveLocks = new Map<string, AssistExclusiveLockRecord>();
const boothSupportNotices = new Map<string, BoothSupportNoticeRecord[]>();
const boothChatMessages = new Map<string, BoothChatMessageRecord[]>();
const boothChatClients = new Map<string, Set<Response>>();
const boothChatLastSentAt = new Map<string, number>();

function getActiveAssistLock(boothId: string, now = Date.now()): AssistExclusiveLockRecord | null {
  const lock = assistExclusiveLocks.get(boothId);
  if (!lock) return null;
  if (lock.expiresAtMs <= now) {
    assistExclusiveLocks.delete(boothId);
    return null;
  }
  return lock;
}

function releaseAssistLock(boothId: string, uid?: string): boolean {
  const lock = assistExclusiveLocks.get(boothId);
  if (!lock) return false;
  if (uid && lock.uid !== uid) return false;
  assistExclusiveLocks.delete(boothId);
  return true;
}

function getActiveSupportNotices(boothId: string, now = Date.now()): BoothSupportNoticeRecord[] {
  const list = boothSupportNotices.get(boothId);
  if (!list || list.length === 0) return [];
  const kept = list.filter((n) => n.expiresAtMs > now);
  if (kept.length === 0) {
    boothSupportNotices.delete(boothId);
    return [];
  }
  if (kept.length !== list.length) {
    boothSupportNotices.set(boothId, kept);
  }
  return kept;
}

function pruneAssistAlerts(now = Date.now()) {
  for (const [id, rec] of assistAlerts.entries()) {
    if (rec.expiresAtMs <= now || rec.status === 'done') {
      assistAlerts.delete(id);
    }
  }
}

function getPendingAssistAlertsForBooth(boothId: string): AssistAlertRecord[] {
  const now = Date.now();
  pruneAssistAlerts(now);
  const out: AssistAlertRecord[] = [];
  for (const rec of assistAlerts.values()) {
    if (rec.boothId === boothId && rec.status === 'pending' && rec.expiresAtMs > now) {
      out.push(rec);
    }
  }
  out.sort((a, b) => a.createdAtMs - b.createdAtMs);
  return out;
}

function pruneBoothChat(now = Date.now()) {
  const cutoff = now - BOOTH_CHAT_TTL_MS;
  for (const [boothId, list] of boothChatMessages.entries()) {
    const alive = list.filter((m) => m.createdAtMs > cutoff).slice(-BOOTH_CHAT_MAX_MESSAGES);
    if (alive.length !== list.length) {
      if (alive.length === 0) {
        boothChatMessages.delete(boothId);
      } else {
        boothChatMessages.set(boothId, alive);
      }
      const clients = boothChatClients.get(boothId);
      if (clients && clients.size > 0) {
        for (const clientRes of Array.from(clients)) {
          const ok = sendSseEvent(clientRes, {
            type: 'prune',
            boothId,
            cutoffMs: cutoff,
          });
          if (!ok) {
            clients.delete(clientRes);
          }
        }
        if (clients.size === 0) {
          boothChatClients.delete(boothId);
        }
      }
    }
  }
  for (const [key, ts] of boothChatLastSentAt.entries()) {
    if (now - ts > 60_000) {
      boothChatLastSentAt.delete(key);
    }
  }
}

function pruneGuestJudgments(now = Date.now()) {
  for (const [id, rec] of guestJudgments.entries()) {
    if (rec.expiresAtMs <= now) {
      guestJudgments.delete(id);
    }
  }
  for (const [uid, awards] of guestPendingAwards.entries()) {
    const alive = awards.filter((a) => a.expiresAtMs > now);
    if (alive.length === 0) {
      guestPendingAwards.delete(uid);
    } else if (alive.length !== awards.length) {
      guestPendingAwards.set(uid, alive);
    }
  }
  pruneBoothChat(now);
}

setInterval(() => pruneGuestJudgments(), 30_000);
setInterval(() => pruneBoothChat(), 15_000);

function getPendingGuestJudgmentsForBooth(boothId: string): GuestJudgmentRecord[] {
  const now = Date.now();
  pruneGuestJudgments(now);
  return Array.from(guestJudgments.values())
    .filter((j) => j.boothId === boothId && j.status === 'pending' && j.expiresAtMs > now)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

function sanitizeBoothId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  return /^[a-zA-Z0-9_-]{1,64}$/.test(cleaned) ? cleaned : '';
}

function sanitizeGuestId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  return /^guest_[a-zA-Z0-9_-]{8,64}$/.test(cleaned) ? cleaned : '';
}

function getOrCreateRoom(boothId: string): WebRtcBoothRoom {
  let room = webrtcRooms.get(boothId);
  if (!room) {
    room = {
      boothId,
      publisher: null,
      viewers: new Map(),
      relayViewers: new Set(),
      latestFrame: null,
      frameSeq: 0,
      lastPublisherSeenAt: null,
    };
    webrtcRooms.set(boothId, room);
  }
  return room;
}

function notifyPublisherRelayState(room: WebRtcBoothRoom) {
  if (!room.publisher) return;
  sendSseEvent(room.publisher.res, {
    type: 'relay_state',
    boothId: room.boothId,
    needed: room.relayViewers.size > 0,
    relayCount: room.relayViewers.size,
  });
}

function sendSseEvent(res: Response, payload: Record<string, unknown>): boolean {
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function notifyRoomCameraStatus(room: WebRtcBoothRoom) {
  const cameraOnline = room.publisher !== null;
  const viewerCount = room.viewers.size;
  for (const [key, viewer] of room.viewers.entries()) {
    const ok = sendSseEvent(viewer.res, {
      type: 'camera_status',
      boothId: room.boothId,
      cameraOnline,
      viewerCount,
      lastSeenAt: room.lastPublisherSeenAt,
    });
    if (!ok) {
      room.viewers.delete(key);
    }
  }
}

function teardownPublisher(room: WebRtcBoothRoom, reason: string, expectedClientKey?: string) {
  if (!room.publisher) return;
  if (expectedClientKey && room.publisher.clientKey !== expectedClientKey) return;
  const prevRes = room.publisher.res;
  room.publisher = null;
  room.latestFrame = null;
  try {
    prevRes.end();
  } catch {
    // ignore already closed response
  }
  notifyRoomCameraStatus(room);

  // Safety interlock: if a play session is active on this booth, send STOP immediately
  if (activeSession && activeSession.boothId === room.boothId) {
    abortActiveSession(reason, true);
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [ticket, data] of webrtcTickets.entries()) {
    if (data.expiresAt <= now) {
      webrtcTickets.delete(ticket);
    }
  }
  for (const room of webrtcRooms.values()) {
    if (room.publisher && now - room.publisher.lastSeenAt > WEBRTC_PUBLISHER_TIMEOUT_MS) {
      teardownPublisher(
        room,
        'カメラ配信がタイムアウトしたため、安全のためSTOPを送信しプレイを中断しました。'
      );
    }
  }
}, 4000);

// Exact timing constants
const HEARTBEAT_INTERVAL_MS = 100;
const BROWSER_KEEPALIVE_TIMEOUT_MS = 450;
const MAX_MOVE_DURATION_MS = 10_000;
const DROP_AUTO_END_MS = 10_000;

type BrokerState = 'unconfigured' | 'disconnected' | 'connecting' | 'connected' | 'error';
type Esp32Status = 'ONLINE' | 'OFFLINE' | 'DROP_SENT_SIMULATION' | 'UNKNOWN';
type PlayCommand = 'START' | 'RIGHT_ON' | 'RIGHT_OFF' | 'BACK_ON' | 'BACK_OFF' | 'STOP';
type AdminManualCommand =
  | 'START'
  | 'RIGHT_ON'
  | 'RIGHT_OFF'
  | 'BACK_ON'
  | 'BACK_OFF'
  | 'DROP'
  | 'STOP'
  | 'HEARTBEAT';
type SessionStage =
  | 'idle'
  | 'started'
  | 'right_moving'
  | 'right_done'
  | 'back_moving'
  | 'awaiting_drop'
  | 'drop_received';

interface ActivePlaySession {
  uid: string;
  tabId: string;
  boothId: string;
  sessionId: string;
  stage: SessionStage;
  startedAt: number;
  lastBrowserPingAt: number;
  moveStartedAt: number | null;
  dropEndsAt: number | null;
}

const VALID_COMMANDS = new Set<PlayCommand>([
  'START',
  'RIGHT_ON',
  'RIGHT_OFF',
  'BACK_ON',
  'BACK_OFF',
  'STOP',
]);

const VALID_ADMIN_COMMANDS = new Set<AdminManualCommand>([
  'START',
  'RIGHT_ON',
  'RIGHT_OFF',
  'BACK_ON',
  'BACK_OFF',
  'DROP',
  'STOP',
  'HEARTBEAT',
]);
const ADMIN_HEARTBEAT_MAX_MS = 90_000;

// ============================================================
// SERVER MQTT STATE
// ============================================================
let mqttClient: MqttClient | null = null;
let brokerState: BrokerState = CREDENTIALS_CONFIGURED ? 'disconnected' : 'unconfigured';
let brokerError: string | null = null;
let esp32Status: Esp32Status = 'OFFLINE';
let lastStatusText: string | null = null;
let lastStatusAt: number | null = null;
let lastCommandSent: string | null = null;
let lastCommandAt: number | null = null;

let activeSession: ActivePlaySession | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let browserWatchdogTimer: NodeJS.Timeout | null = null;
let moveCutoffTimer: NodeJS.Timeout | null = null;
let dropEndTimer: NodeJS.Timeout | null = null;

// Admin manual direct control (camera-free maintenance / testing)
let adminManualCutoffTimer: NodeJS.Timeout | null = null;
let adminManualHeartbeatTimer: NodeJS.Timeout | null = null;
let adminManualHeartbeatAutoStopTimer: NodeJS.Timeout | null = null;
let adminManualActive = false;
let adminManualMoving: 'RIGHT' | 'BACK' | null = null;
let adminManualHeartbeatActive = false;

const sseClients = new Set<Response>();

function buildPublicStatus() {
  return {
    brokerState,
    brokerError,
    credentialsConfigured: CREDENTIALS_CONFIGURED,
    esp32Status,
    lastStatusText,
    lastStatusAt,
    lastCommandSent,
    lastCommandAt,
    controlTopic: MQTT_CONTROL_TOPIC,
    statusTopic: MQTT_STATUS_TOPIC,
    simulationMode: true,
    latencyText: '測定不可',
    sessionActive: activeSession !== null,
    activeBoothId: activeSession?.boothId || null,
    activeStage: activeSession?.stage || 'idle',
    activeDropEndsAt: activeSession?.dropEndsAt ?? null,
    adminManualActive,
    adminManualMoving,
    adminManualHeartbeatActive,
    updatedAt: Date.now(),
  };
}

function broadcastStatus() {
  const payload = `data: ${JSON.stringify(buildPublicStatus())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function clearSessionTimers() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (browserWatchdogTimer) {
    clearInterval(browserWatchdogTimer);
    browserWatchdogTimer = null;
  }
  if (moveCutoffTimer) {
    clearTimeout(moveCutoffTimer);
    moveCutoffTimer = null;
  }
  if (dropEndTimer) {
    clearTimeout(dropEndTimer);
    dropEndTimer = null;
  }
}

function scheduleDropAutoEnd() {
  if (!activeSession) return;
  if (dropEndTimer) {
    clearTimeout(dropEndTimer);
    dropEndTimer = null;
  }
  activeSession.dropEndsAt = Date.now() + DROP_AUTO_END_MS;
  dropEndTimer = setTimeout(() => {
    publishPlaintext('STOP');
    clearSessionTimers();
    activeSession = null;
    broadcastStatus();
  }, DROP_AUTO_END_MS);
}

function publishPlaintext(cmd: string): boolean {
  if (!mqttClient || !mqttClient.connected || brokerState !== 'connected') {
    return false;
  }
  // QoS 0, Retain false, never buffered for stale replay
  mqttClient.publish(MQTT_CONTROL_TOPIC, cmd, { qos: 0, retain: false });
  if (cmd !== 'HEARTBEAT') {
    lastCommandSent = cmd;
    lastCommandAt = Date.now();
  }
  return true;
}

function stopHeartbeatLoop() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function stopAdminHeartbeatLoop() {
  if (adminManualHeartbeatTimer) {
    clearInterval(adminManualHeartbeatTimer);
    adminManualHeartbeatTimer = null;
  }
  if (adminManualHeartbeatAutoStopTimer) {
    clearTimeout(adminManualHeartbeatAutoStopTimer);
    adminManualHeartbeatAutoStopTimer = null;
  }
  adminManualHeartbeatActive = false;
}

function clearAdminManualTimers(clearActive = true) {
  if (adminManualCutoffTimer) {
    clearTimeout(adminManualCutoffTimer);
    adminManualCutoffTimer = null;
  }
  stopAdminHeartbeatLoop();
  adminManualMoving = null;
  if (clearActive) {
    adminManualActive = false;
  }
}

function startAdminHeartbeatLoop() {
  stopAdminHeartbeatLoop();
  adminManualHeartbeatActive = true;
  adminManualHeartbeatTimer = setInterval(() => {
    if (!mqttClient?.connected || brokerState !== 'connected') {
      stopAdminHeartbeatLoop();
      broadcastStatus();
      return;
    }
    publishPlaintext('HEARTBEAT');
  }, HEARTBEAT_INTERVAL_MS);
  adminManualHeartbeatAutoStopTimer = setTimeout(() => {
    stopAdminHeartbeatLoop();
    adminManualActive = false;
    broadcastStatus();
  }, ADMIN_HEARTBEAT_MAX_MS);
}

function abortActiveSession(reason: string, sendStop = true) {
  const hadSession = activeSession !== null;
  clearSessionTimers();
  activeSession = null;
  clearAdminManualTimers(true);
  if (sendStop && mqttClient?.connected) {
    publishPlaintext('STOP');
  }
  if (hadSession) {
    brokerError = reason || null;
  }
  broadcastStatus();
}

function startHeartbeatLoop() {
  stopHeartbeatLoop();
  heartbeatTimer = setInterval(() => {
    if (!activeSession || !mqttClient?.connected || brokerState !== 'connected') {
      stopHeartbeatLoop();
      return;
    }
    const s = activeSession.stage;
    if (s === 'started' || s === 'right_moving' || s === 'right_done' || s === 'back_moving') {
      publishPlaintext('HEARTBEAT');
    } else {
      stopHeartbeatLoop();
    }
  }, HEARTBEAT_INTERVAL_MS);
}

function startBrowserWatchdog() {
  if (browserWatchdogTimer) clearInterval(browserWatchdogTimer);
  browserWatchdogTimer = setInterval(() => {
    if (!activeSession) {
      if (browserWatchdogTimer) {
        clearInterval(browserWatchdogTimer);
        browserWatchdogTimer = null;
      }
      return;
    }
    const s = activeSession.stage;
    const requiresPing =
      s === 'started' || s === 'right_moving' || s === 'right_done' || s === 'back_moving';
    if (requiresPing && Date.now() - activeSession.lastBrowserPingAt > BROWSER_KEEPALIVE_TIMEOUT_MS) {
      abortActiveSession('ブラウザからの通信が途絶えたため、HEARTBEATを停止しSTOPを送信しました。', true);
    }
  }, 150);
}

function connectServerMqtt() {
  if (!CREDENTIALS_CONFIGURED) {
    brokerState = 'unconfigured';
    brokerError = 'サーバー側Secrets（MQTT_USERNAME / MQTT_PASSWORD）が未設定です。';
    broadcastStatus();
    return;
  }

  if (mqttClient) {
    try {
      mqttClient.end(true);
    } catch {
      // ignore teardown error
    }
    mqttClient = null;
  }

  brokerState = 'connecting';
  brokerError = null;
  broadcastStatus();

  const clientId = `lucky_srv_${Math.random().toString(16).slice(2, 10)}`;
  const client = mqtt.connect(MQTT_URL, {
    clientId,
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,
    clean: true,
    queueQoSZero: false, // Never buffer/replay stale control signals
    reconnectPeriod: 3000,
    connectTimeout: 8000,
    keepalive: 15,
    rejectUnauthorized: true,
  });

  client.on('connect', () => {
    brokerState = 'connected';
    brokerError = null;
    // Never auto-resume any previous play session on reconnect
    if (activeSession) {
      abortActiveSession('再接続時は自動でプレイを再開しません。', false);
    }
    client.subscribe(MQTT_STATUS_TOPIC, { qos: 0 }, (err) => {
      if (err) {
        brokerError = `状態トピック購読エラー: ${err.message}`;
      }
      broadcastStatus();
    });
  });

  client.on('message', (topic, message) => {
    if (topic !== MQTT_STATUS_TOPIC) return;
    const text = message.toString('utf8').trim();
    lastStatusText = text;
    lastStatusAt = Date.now();

    if (text === 'ONLINE') {
      esp32Status = 'ONLINE';
    } else if (text === 'OFFLINE') {
      esp32Status = 'OFFLINE';
      if (activeSession) {
        abortActiveSession('ESP32がOFFLINEになったためプレイを中断しました。', false);
        return;
      }
    } else if (text === 'DROP_SENT_SIMULATION') {
      esp32Status = 'DROP_SENT_SIMULATION';
      if (activeSession && activeSession.stage === 'awaiting_drop') {
        activeSession.stage = 'drop_received';
        stopHeartbeatLoop();
        // Keep the 8-second post-BACK_OFF countdown running (do not cut short to 600ms)
        if (!dropEndTimer) {
          scheduleDropAutoEnd();
        }
        broadcastStatus();
        return;
      }
    }

    broadcastStatus();
  });

  client.on('error', (err) => {
    brokerState = 'error';
    brokerError = err.message || 'MQTT接続エラー';
    esp32Status = 'OFFLINE';
    abortActiveSession('MQTTエラーによりプレイを中断しました。', false);
  });

  client.on('close', () => {
    if (brokerState !== 'error') {
      brokerState = 'disconnected';
    }
    esp32Status = 'OFFLINE';
    abortActiveSession('MQTT接続が切断されたためプレイを中断しました。', false);
  });

  client.on('offline', () => {
    brokerState = 'disconnected';
    esp32Status = 'OFFLINE';
    abortActiveSession('MQTTブローカーがオフラインです。', false);
  });

  mqttClient = client;
}

// ============================================================
// AUTH & PERMISSION HELPERS (No IAM needed!)
// ============================================================
async function verifyCaller(req: Request): Promise<{ decoded: DecodedIdToken; idToken: string } | null> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    return { decoded, idToken };
  } catch {
    return null;
  }
}

async function resolveCallerOrGuest(
  req: Request
): Promise<
  | { uid: string; isGuest: false; decoded: DecodedIdToken; idToken: string }
  | { uid: string; isGuest: true }
  | null
> {
  const authResult = await verifyCaller(req);
  if (authResult) {
    return {
      uid: authResult.decoded.uid,
      isGuest: false,
      decoded: authResult.decoded,
      idToken: authResult.idToken,
    };
  }
  const guestId = sanitizeGuestId(req.headers['x-guest-id']);
  if (guestId) {
    return { uid: guestId, isGuest: true };
  }
  return null;
}

async function fetchFirestoreDoc(docPath: string, idToken?: string): Promise<Record<string, unknown> | null> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
  try {
    const headers: Record<string, string> = {};
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    return json.fields || null;
  } catch {
    return null;
  }
}

async function fetchFirestoreCollection(
  collectionPath: string,
  idToken?: string,
  pageSize = 200
): Promise<Array<{ id: string; fields: Record<string, unknown>; createTime?: string }>> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${collectionPath}?pageSize=${pageSize}`;
  try {
    const headers: Record<string, string> = {};
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown>; createTime?: string }>;
    };
    const docs = Array.isArray(json.documents) ? json.documents : [];
    return docs
      .map((d) => {
        const parts = (d.name || '').split('/');
        return {
          id: parts[parts.length - 1] || '',
          fields: d.fields || {},
          createTime: d.createTime,
        };
      })
      .filter((d) => Boolean(d.id));
  } catch {
    return [];
  }
}

function getTimestampFieldMillis(
  fields: Record<string, unknown> | null,
  name: string,
  fallbackId?: string,
  fallbackCreateTime?: string
): number {
  const f = fields?.[name] as { timestampValue?: string } | undefined;
  if (typeof f?.timestampValue === 'string') {
    const ms = Date.parse(f.timestampValue);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (typeof fallbackCreateTime === 'string') {
    const ms = Date.parse(fallbackCreateTime);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (fallbackId) {
    const m = /^char_(\d+)/.exec(fallbackId);
    if (m) {
      const ms = Number(m[1]);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
  }
  return 0;
}

function getStringField(fields: Record<string, unknown> | null, name: string): string | null {
  if (!fields || !fields[name]) return null;
  const f = fields[name] as { stringValue?: string; nullValue?: unknown };
  return typeof f.stringValue === 'string' ? f.stringValue : null;
}

function getNumberField(fields: Record<string, unknown> | null, name: string): number | null {
  if (!fields || !fields[name]) return null;
  const f = fields[name] as { integerValue?: string | number; doubleValue?: number };
  if (typeof f.doubleValue === 'number') return f.doubleValue;
  if (typeof f.integerValue === 'number') return f.integerValue;
  if (typeof f.integerValue === 'string') {
    const parsed = Number(f.integerValue);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function getBoolField(fields: Record<string, unknown> | null, name: string): boolean | null {
  if (!fields || !fields[name]) return null;
  const f = fields[name] as { booleanValue?: boolean };
  return typeof f.booleanValue === 'boolean' ? f.booleanValue : null;
}

async function checkIsAdmin(decoded: DecodedIdToken, idToken: string): Promise<boolean> {
  if (decoded.email === BOOTSTRAP_ADMIN_EMAIL && decoded.email_verified === true) {
    return true;
  }
  const doc = await fetchFirestoreDoc(`admins/${encodeURIComponent(decoded.uid)}`, idToken);
  return doc !== null;
}

async function checkIsBroadcaster(decoded: DecodedIdToken, idToken: string): Promise<{ allowed: boolean; isAdmin: boolean }> {
  const isAdminUser = await checkIsAdmin(decoded, idToken);
  if (isAdminUser) {
    return { allowed: true, isAdmin: true };
  }
  if (decoded.email_verified !== true) {
    return { allowed: false, isAdmin: false };
  }
  const doc = await fetchFirestoreDoc(`broadcasters/${encodeURIComponent(decoded.uid)}`, idToken);
  return { allowed: doc !== null, isAdmin: false };
}

async function verifyBoothPlayPermission(
  boothId: string,
  decoded: DecodedIdToken,
  idToken: string,
  opts?: {
    requireCoinCheck?: boolean;
    sessionId?: string;
    historyId?: string;
    txId?: string;
    prizeId?: string;
    usedItemId?: string;
  }
): Promise<{ allowed: boolean; isAdmin: boolean; reason?: string }> {
  const isAdmin = await checkIsAdmin(decoded, idToken);
  const safeBoothId = boothId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeBoothId) {
    return { allowed: false, isAdmin, reason: 'ブースIDが不正です。' };
  }
  const fields = await fetchFirestoreDoc(`booths/${encodeURIComponent(safeBoothId)}`, idToken);
  if (!fields) {
    return { allowed: false, isAdmin, reason: 'ブース情報を確認できませんでした。' };
  }

  const currentPlayerId = getStringField(fields, 'currentPlayerId');
  const currentSessionId = getStringField(fields, 'currentSessionId');
  const boothStatus = getStringField(fields, 'status');
  const emergencyStopped = getBoolField(fields, 'emergencyStopped') === true;
  const turnExpiresAt = getNumberField(fields, 'turnExpiresAt');
  const boothPrizeId = getStringField(fields, 'prizeId') || '';
  const boothPriceCoins = getNumberField(fields, 'priceCoins') ?? 0;

  // Admin can always issue STOP regardless of lock
  if (isAdmin && !opts?.requireCoinCheck) {
    return { allowed: true, isAdmin: true };
  }

  if (boothStatus !== 'active' || emergencyStopped) {
    return { allowed: false, isAdmin, reason: 'ブースが停止中または緊急停止中です。' };
  }
  if (currentPlayerId !== decoded.uid) {
    return { allowed: false, isAdmin, reason: '現在のプレイ操作権限がありません。' };
  }
  if (turnExpiresAt !== null && turnExpiresAt < Date.now()) {
    return { allowed: false, isAdmin, reason: 'プレイ有効期限が切れています。' };
  }

  // Server-side coin consumption verification on START (supports per-prize pricing)
  if (opts?.requireCoinCheck) {
    if (opts.sessionId && currentSessionId && currentSessionId !== opts.sessionId) {
      return { allowed: false, isAdmin, reason: 'セッションIDが一致しません。' };
    }

    let expectedPriceCoins = Math.max(0, Math.round(boothPriceCoins));
    const safePrizeId = (opts.prizeId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const lookupPrizeId = safePrizeId || boothPrizeId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (lookupPrizeId) {
      const prizeFields = await fetchFirestoreDoc(`prizes/${encodeURIComponent(lookupPrizeId)}`, idToken);
      if (prizeFields) {
        const prizeBoothId = getStringField(prizeFields, 'boothId') || '';
        const prizePriceCoins = getNumberField(prizeFields, 'priceCoins');
        const belongsToBooth =
          !prizeBoothId || prizeBoothId === safeBoothId || boothPrizeId === lookupPrizeId;
        if (belongsToBooth && prizePriceCoins !== null && prizePriceCoins >= 0) {
          expectedPriceCoins = Math.round(prizePriceCoins);
        }

        // Enforce sequential character unlock order (oldest added character first)
        const prizeType = getStringField(prizeFields, 'prizeType') || '';
        const rewardCharacterId = getStringField(prizeFields, 'rewardCharacterId') || '';
        if (belongsToBooth && prizeType === 'character' && rewardCharacterId) {
          const [charDocs, dexDocs] = await Promise.all([
            fetchFirestoreCollection('characters', idToken, 200),
            fetchFirestoreCollection(`users/${encodeURIComponent(decoded.uid)}/pokedex`, idToken, 200),
          ]);
          const ordered = charDocs.sort((a, b) => {
            const diff =
              getTimestampFieldMillis(a.fields, 'createdAt', a.id, a.createTime) -
              getTimestampFieldMillis(b.fields, 'createdAt', b.id, b.createTime);
            if (diff !== 0) return diff;
            return a.id.localeCompare(b.id);
          });
          const idx = ordered.findIndex((c) => c.id === rewardCharacterId);
          if (idx > 0) {
            const ownedIds = new Set(
              dexDocs
                .filter((d) => (getNumberField(d.fields, 'obtainCount') ?? 1) > 0)
                .map((d) => d.id)
            );
            const prevChar = ordered[idx - 1];
            const unlocked = ownedIds.has(rewardCharacterId) || ownedIds.has(prevChar.id);
            if (!unlocked) {
              const prevName = getStringField(prevChar.fields, 'name') || prevChar.id;
              return {
                allowed: false,
                isAdmin,
                reason: `このキャラクターは未解放です。先に「${prevName}」を獲得するとプレイできます。`,
              };
            }
          }
        }
      }
    }

    // Apply eligible item discount / free play ticket when usedItemId is supplied
    const safeUsedItemId = (opts.usedItemId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (safeUsedItemId && expectedPriceCoins > 0) {
      const itemFields = await fetchFirestoreDoc(`items/${encodeURIComponent(safeUsedItemId)}`, idToken);
      if (itemFields) {
        const arrayVal = (itemFields.targetBoothIds as { arrayValue?: { values?: { stringValue?: string }[] } } | undefined)?.arrayValue?.values;
        const targetBooths = Array.isArray(arrayVal)
          ? arrayVal.map((v) => v.stringValue || '').filter(Boolean)
          : [];
        const eligible = targetBooths.length === 0 || targetBooths.includes(safeBoothId);
        if (eligible) {
          const efKind = getStringField(itemFields, 'effectKind') || '';
          const efVal = Math.max(0, Number(getNumberField(itemFields, 'effectValue') ?? 0));
          if (efKind === 'free_play') {
            expectedPriceCoins = 0;
          } else if (efKind === 'discount_pct') {
            const pct = Math.min(100, efVal);
            expectedPriceCoins = Math.max(0, Math.round(expectedPriceCoins * (1 - pct / 100)));
          } else if (efKind === 'discount_flat') {
            expectedPriceCoins = Math.max(0, Math.round(expectedPriceCoins - efVal));
          }
        }
      }
    }

    if (expectedPriceCoins > 0) {
      const safeHistoryId = (opts.historyId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const safeTxId = (opts.txId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!safeHistoryId || !safeTxId) {
        return { allowed: false, isAdmin, reason: 'コイン消費記録IDが不足しています。' };
      }
      if (usedTxIds.has(safeTxId)) {
        return { allowed: false, isAdmin, reason: 'このコイン消費記録は既に使用済みです。' };
      }

      let histFields: Record<string, unknown> | null = null;
      let txFields: Record<string, unknown> | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        [histFields, txFields] = await Promise.all([
          fetchFirestoreDoc(`playHistory/${encodeURIComponent(safeHistoryId)}`, idToken),
          fetchFirestoreDoc(`coinHistory/${encodeURIComponent(safeTxId)}`, idToken),
        ]);
        if (histFields && txFields) break;
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }

      if (!histFields || !txFields) {
        return { allowed: false, isAdmin, reason: 'プレイ履歴またはコイン消費記録を確認できませんでした。' };
      }

      const histUid = getStringField(histFields, 'uid');
      const histBoothId = getStringField(histFields, 'boothId');
      const histSessionId = getStringField(histFields, 'sessionId');
      const histResult = getStringField(histFields, 'result');
      const histCost = Math.round(getNumberField(histFields, 'costCoins') ?? 0);

      if (
        histUid !== decoded.uid ||
        histBoothId !== safeBoothId ||
        histSessionId !== opts.sessionId ||
        histResult !== 'playing' ||
        histCost !== expectedPriceCoins
      ) {
        console.warn('playHistory integrity mismatch', {
          boothId: safeBoothId,
          prizeId: lookupPrizeId || null,
          uidMatch: histUid === decoded.uid,
          boothMatch: histBoothId === safeBoothId,
          sessionMatch: histSessionId === opts.sessionId,
          histResult,
          histCost,
          expectedPriceCoins,
        });
        return { allowed: false, isAdmin, reason: 'プレイ記録の整合性検証に失敗しました。' };
      }

      const txUid = getStringField(txFields, 'uid');
      const txBoothId = getStringField(txFields, 'boothId');
      const txType = getStringField(txFields, 'type');
      const txAmount = Math.round(getNumberField(txFields, 'amount') ?? 0);

      if (
        txUid !== decoded.uid ||
        txBoothId !== safeBoothId ||
        txType !== 'consume' ||
        txAmount !== -expectedPriceCoins
      ) {
        console.warn('coinHistory integrity mismatch', {
          boothId: safeBoothId,
          prizeId: lookupPrizeId || null,
          uidMatch: txUid === decoded.uid,
          boothMatch: txBoothId === safeBoothId,
          txType,
          txAmount,
          expectedPriceCoins,
        });
        return { allowed: false, isAdmin, reason: 'コイン消費額のサーバー検証に失敗しました。' };
      }

      usedTxIds.add(safeTxId);
      if (usedTxIds.size > 500) {
        const oldest = usedTxIds.values().next().value;
        if (oldest) usedTxIds.delete(oldest);
      }
    }
  }

  return { allowed: true, isAdmin };
}

// ============================================================
// EXPRESS SERVER
// ============================================================
async function startServer() {
  const app = express();

  // CORS support for split static frontend deployments (e.g. https://lucky-online.pages.dev)
  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || 'https://lucky-online.pages.dev')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && (allowedOrigins.has('*') || allowedOrigins.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Guest-Id');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  const healthPayload = () => ({
    ok: true,
    status: 'ok',
    service: 'lucky-online-server',
    mqtt: brokerState,
    esp32: esp32Status,
    uptimeSec: Math.round(process.uptime()),
    updatedAt: Date.now(),
  });
  app.get('/health', (_req: Request, res: Response) => {
    res.json(healthPayload());
  });
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(healthPayload());
  });

  // Public non-PII SSE stream for live MQTT/ESP32 status
  app.get('/api/mqtt/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    sseClients.add(res);
    res.write(`data: ${JSON.stringify(buildPublicStatus())}\n\n`);

    const ping = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  });

  app.get('/api/mqtt/status', (_req: Request, res: Response) => {
    res.json(buildPublicStatus());
  });

  // Trigger manual reconnect (never resumes play)
  app.post('/api/mqtt/reconnect', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    if (!CREDENTIALS_CONFIGURED) {
      res.status(503).json({
        error: 'サーバー側Secrets（MQTT_USERNAME / MQTT_PASSWORD）が未設定です。',
      });
      return;
    }
    connectServerMqtt();
    res.json(buildPublicStatus());
  });

  // Browser keepalive ping during active play (prevents orphaned HEARTBEATs; supports signed-in & guest players)
  app.post('/api/mqtt/keepalive', async (req: Request, res: Response) => {
    const caller = await resolveCallerOrGuest(req);
    if (!caller) {
      res.status(401).json({ error: '認証が必要です。' });
      return;
    }
    const body = (req.body || {}) as { tabId?: unknown };
    const tabId = typeof body.tabId === 'string' ? body.tabId.trim() : '';
    if (!activeSession || activeSession.uid !== caller.uid) {
      res.status(409).json({ error: '有効なプレイセッションがありません。' });
      return;
    }
    if (activeSession.tabId && activeSession.tabId !== tabId) {
      res.status(409).json({ error: '別タブまたは別端末でプレイ中です。' });
      return;
    }
    activeSession.lastBrowserPingAt = Date.now();
    res.json({ ok: true, stage: activeSession.stage });
  });

  // Authenticated or guest plaintext MQTT command endpoint
  app.post('/api/mqtt/command', async (req: Request, res: Response) => {
    const caller = await resolveCallerOrGuest(req);
    if (!caller) {
      res.status(401).json({ error: '認証が必要です。' });
      return;
    }

    const body = req.body as {
      boothId?: unknown;
      sessionId?: unknown;
      tabId?: unknown;
      historyId?: unknown;
      txId?: unknown;
      prizeId?: unknown;
      usedItemId?: unknown;
      cmd?: unknown;
    };
    const boothId = typeof body.boothId === 'string' ? body.boothId.trim() : '';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const tabId = typeof body.tabId === 'string' ? body.tabId.trim() : '';
    const historyId = typeof body.historyId === 'string' ? body.historyId.trim() : '';
    const txId = typeof body.txId === 'string' ? body.txId.trim() : '';
    const prizeId = typeof body.prizeId === 'string' ? body.prizeId.trim() : '';
    const usedItemId = typeof body.usedItemId === 'string' ? body.usedItemId.trim() : '';
    const cmd = typeof body.cmd === 'string' ? (body.cmd.trim() as PlayCommand) : ('' as PlayCommand);

    if (!boothId || !VALID_COMMANDS.has(cmd)) {
      res.status(400).json({ error: '不正なコマンドです。' });
      return;
    }

    let isAdmin = false;
    if (!caller.isGuest) {
      const perm = await verifyBoothPlayPermission(boothId, caller.decoded, caller.idToken, {
        requireCoinCheck: cmd === 'START',
        sessionId,
        historyId,
        txId,
        prizeId,
        usedItemId,
      });
      if (!perm.allowed) {
        res.status(403).json({ error: perm.reason || '操作権限がありません。' });
        return;
      }
      isAdmin = perm.isAdmin;
    } else if (cmd === 'START') {
      const safeBoothId = sanitizeBoothId(boothId);
      const fields = safeBoothId ? await fetchFirestoreDoc(`booths/${encodeURIComponent(safeBoothId)}`) : null;
      if (!fields) {
        res.status(404).json({ error: 'ブース情報を確認できませんでした。' });
        return;
      }
      const boothStatus = getStringField(fields, 'status');
      const emergencyStopped = getBoolField(fields, 'emergencyStopped') === true;
      const restocking = getBoolField(fields, 'restocking') === true;
      const currentPlayerId = getStringField(fields, 'currentPlayerId');
      const turnExpiresAt = getNumberField(fields, 'turnExpiresAt');
      if (boothStatus !== 'active' || emergencyStopped) {
        res.status(403).json({ error: 'ブースが停止中または緊急停止中です。' });
        return;
      }
      if (restocking) {
        res.status(409).json({ error: 'ただいま景品補充中のためプレイできません。' });
        return;
      }
      if (
        currentPlayerId &&
        currentPlayerId !== caller.uid &&
        (turnExpiresAt === null || turnExpiresAt > Date.now())
      ) {
        res.status(409).json({ error: '他のプレイヤーが操作中です。' });
        return;
      }
    }

    // Enforce assist-gauge exclusive lock (until won) on START
    if (cmd === 'START' && !isAdmin) {
      const safeBoothIdForLock = sanitizeBoothId(boothId);
      const lock = safeBoothIdForLock ? getActiveAssistLock(safeBoothIdForLock) : null;
      if (lock && lock.uid !== caller.uid) {
        res.status(409).json({
          error: `現在「${lock.displayName}」さんがアシスト達成中のため、景品を獲得するまで専用台となっています。`,
        });
        return;
      }
    }

    if (brokerState !== 'connected' || !mqttClient?.connected) {
      res.status(503).json({ error: 'MQTTブローカーに接続されていません。' });
      return;
    }

    // STOP is always allowed for admin, or for the owning tab/user when safe
    if (cmd === 'STOP') {
      if (
        !isAdmin &&
        activeSession &&
        (activeSession.uid !== caller.uid ||
          (activeSession.tabId && tabId && activeSession.tabId !== tabId))
      ) {
        res.status(409).json({ error: '別タブまたは別端末のプレイを終了できません。' });
        return;
      }
      const ok = publishPlaintext('STOP');
      clearSessionTimers();
      activeSession = null;
      broadcastStatus();
      res.json({ ok, cmd: 'STOP', status: buildPublicStatus() });
      return;
    }

    // Require ESP32 to be ONLINE (or simulation ready) for non-STOP commands
    if (esp32Status === 'OFFLINE') {
      res.status(503).json({ error: 'ESP32がOFFLINEのため操作できません。' });
      return;
    }

    const now = Date.now();

    if (cmd === 'START') {
      if (activeSession) {
        res.status(409).json({
          error:
            activeSession.uid === caller.uid
              ? '別端末または別タブで既にプレイ中です。'
              : '他のプレイヤーが操作中です。',
        });
        return;
      }
      if (!tabId) {
        res.status(400).json({ error: 'タブ識別子が不足しています。' });
        return;
      }
      clearSessionTimers();
      activeSession = {
        uid: caller.uid,
        tabId,
        boothId,
        sessionId: sessionId || `sess_${now}`,
        stage: 'started',
        startedAt: now,
        lastBrowserPingAt: now,
        moveStartedAt: null,
        dropEndsAt: null,
      };
      const ok = publishPlaintext('START');
      if (!ok) {
        activeSession = null;
        res.status(503).json({ error: 'START信号の送信に失敗しました。' });
        return;
      }
      startHeartbeatLoop();
      startBrowserWatchdog();
      broadcastStatus();
      res.json({ ok: true, cmd: 'START', status: buildPublicStatus() });
      return;
    }

    // Enforce active session ownership, tab identity, and strict play sequence
    if (!activeSession || activeSession.uid !== caller.uid) {
      res.status(409).json({ error: '先にSTARTでプレイを開始してください。' });
      return;
    }
    if (activeSession.tabId && activeSession.tabId !== tabId) {
      res.status(409).json({ error: '別端末または別タブからの操作は禁止されています。' });
      return;
    }
    if (activeSession.boothId !== boothId) {
      res.status(409).json({ error: '別のブースでプレイ中です。' });
      return;
    }
    activeSession.lastBrowserPingAt = now;

    if (cmd === 'RIGHT_ON') {
      if (activeSession.stage !== 'started') {
        res.status(409).json({ error: '現在の状態ではRIGHT_ONを送信できません。' });
        return;
      }
      activeSession.stage = 'right_moving';
      activeSession.moveStartedAt = now;
      publishPlaintext('RIGHT_ON');
      if (moveCutoffTimer) clearTimeout(moveCutoffTimer);
      moveCutoffTimer = setTimeout(() => {
        if (activeSession && activeSession.stage === 'right_moving') {
          publishPlaintext('RIGHT_OFF');
          activeSession.stage = 'right_done';
          activeSession.moveStartedAt = null;
          broadcastStatus();
        }
      }, MAX_MOVE_DURATION_MS);
    } else if (cmd === 'RIGHT_OFF') {
      if (activeSession.stage !== 'right_moving') {
        res.status(409).json({ error: '現在の状態ではRIGHT_OFFを送信できません。' });
        return;
      }
      if (moveCutoffTimer) {
        clearTimeout(moveCutoffTimer);
        moveCutoffTimer = null;
      }
      publishPlaintext('RIGHT_OFF');
      activeSession.stage = 'right_done';
      activeSession.moveStartedAt = null;
    } else if (cmd === 'BACK_ON') {
      if (activeSession.stage !== 'right_done') {
        res.status(409).json({ error: '右移動完了後にBACK_ONを送信してください。' });
        return;
      }
      activeSession.stage = 'back_moving';
      activeSession.moveStartedAt = now;
      publishPlaintext('BACK_ON');
      if (moveCutoffTimer) clearTimeout(moveCutoffTimer);
      moveCutoffTimer = setTimeout(() => {
        if (activeSession && activeSession.stage === 'back_moving') {
          publishPlaintext('BACK_OFF');
          stopHeartbeatLoop();
          activeSession.stage = 'awaiting_drop';
          activeSession.moveStartedAt = null;
          scheduleDropAutoEnd();
          broadcastStatus();
        }
      }, MAX_MOVE_DURATION_MS);
    } else if (cmd === 'BACK_OFF') {
      if (activeSession.stage !== 'back_moving') {
        res.status(409).json({ error: '現在の状態ではBACK_OFFを送信できません。' });
        return;
      }
      if (moveCutoffTimer) {
        clearTimeout(moveCutoffTimer);
        moveCutoffTimer = null;
      }
      publishPlaintext('BACK_OFF');
      // Stop HEARTBEAT right after BACK_OFF as specified, and auto-end after 8 seconds
      stopHeartbeatLoop();
      activeSession.stage = 'awaiting_drop';
      activeSession.moveStartedAt = null;
      scheduleDropAutoEnd();
    }

    broadcastStatus();
    res.json({ ok: true, cmd, status: buildPublicStatus() });
  });

  // Admin-only direct ESP32 control (no camera, coin, or play sequence required)
  app.post('/api/admin/mqtt/control', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: '管理者ログインが必要です。' });
      return;
    }
    const isAdminUser = await checkIsAdmin(authResult.decoded, authResult.idToken);
    if (!isAdminUser) {
      res.status(403).json({ error: '管理者権限が必要です。' });
      return;
    }

    const body = (req.body || {}) as { cmd?: unknown; keepHeartbeat?: unknown };
    const cmd = typeof body.cmd === 'string' ? (body.cmd.trim().toUpperCase() as AdminManualCommand) : ('' as AdminManualCommand);
    if (!VALID_ADMIN_COMMANDS.has(cmd)) {
      res.status(400).json({ error: '不正な操作コマンドです。' });
      return;
    }

    if (brokerState !== 'connected' || !mqttClient?.connected) {
      res.status(503).json({ error: 'MQTTブローカーに接続されていません。' });
      return;
    }

    if (cmd !== 'STOP' && activeSession !== null) {
      res.status(409).json({
        error: '現在プレイヤーが操作中のため手動操作できません（緊急停止は可能）。',
      });
      return;
    }

    let sentPayload: string = cmd;
    let ok = false;

    if (cmd === 'STOP') {
      clearAdminManualTimers(true);
      clearSessionTimers();
      activeSession = null;
      ok = publishPlaintext('STOP');
      sentPayload = 'STOP';
    } else if (cmd === 'START') {
      if (adminManualCutoffTimer) {
        clearTimeout(adminManualCutoffTimer);
        adminManualCutoffTimer = null;
      }
      adminManualMoving = null;
      ok = publishPlaintext('START');
      sentPayload = 'START';
      if (ok) {
        adminManualActive = true;
        startAdminHeartbeatLoop();
      }
    } else if (cmd === 'RIGHT_ON') {
      if (adminManualCutoffTimer) clearTimeout(adminManualCutoffTimer);
      ok = publishPlaintext('RIGHT_ON');
      sentPayload = 'RIGHT_ON';
      if (ok) {
        adminManualMoving = 'RIGHT';
        adminManualCutoffTimer = setTimeout(() => {
          if (adminManualMoving === 'RIGHT') {
            publishPlaintext('RIGHT_OFF');
            adminManualMoving = null;
            adminManualCutoffTimer = null;
            broadcastStatus();
          }
        }, MAX_MOVE_DURATION_MS);
      }
    } else if (cmd === 'RIGHT_OFF') {
      if (adminManualCutoffTimer) {
        clearTimeout(adminManualCutoffTimer);
        adminManualCutoffTimer = null;
      }
      adminManualMoving = null;
      ok = publishPlaintext('RIGHT_OFF');
      sentPayload = 'RIGHT_OFF';
    } else if (cmd === 'BACK_ON') {
      if (adminManualCutoffTimer) clearTimeout(adminManualCutoffTimer);
      ok = publishPlaintext('BACK_ON');
      sentPayload = 'BACK_ON';
      if (ok) {
        adminManualMoving = 'BACK';
        adminManualCutoffTimer = setTimeout(() => {
          if (adminManualMoving === 'BACK') {
            publishPlaintext('BACK_OFF');
            stopAdminHeartbeatLoop();
            adminManualMoving = null;
            adminManualActive = false;
            adminManualCutoffTimer = null;
            broadcastStatus();
          }
        }, MAX_MOVE_DURATION_MS);
      }
    } else if (cmd === 'BACK_OFF' || cmd === 'DROP') {
      if (adminManualCutoffTimer) {
        clearTimeout(adminManualCutoffTimer);
        adminManualCutoffTimer = null;
      }
      stopAdminHeartbeatLoop();
      adminManualMoving = null;
      adminManualActive = false;
      ok = publishPlaintext('BACK_OFF');
      sentPayload = 'BACK_OFF';
    } else if (cmd === 'HEARTBEAT') {
      if (body.keepHeartbeat === true) {
        startAdminHeartbeatLoop();
        ok = publishPlaintext('HEARTBEAT');
      } else if (body.keepHeartbeat === false) {
        stopAdminHeartbeatLoop();
        ok = true;
      } else {
        ok = publishPlaintext('HEARTBEAT');
      }
      sentPayload = 'HEARTBEAT';
    }

    broadcastStatus();
    res.json({ ok, cmd, sentPayload, status: buildPublicStatus() });
  });

  // ============================================================
  // WEBRTC SERVER SIGNALING & AUTHENTICATION
  // ============================================================

  // Public non-PII camera online status summary (no UIDs, no SDP, no secrets)
  app.get('/api/webrtc/statuses', (_req: Request, res: Response) => {
    const summary: Record<string, { cameraOnline: boolean; viewerCount: number; lastSeenAt: number | null }> = {};
    for (const [boothId, room] of webrtcRooms.entries()) {
      summary[boothId] = {
        cameraOnline: room.publisher !== null,
        viewerCount: room.viewers.size,
        lastSeenAt: room.lastPublisherSeenAt,
      };
    }
    res.json({ booths: summary, updatedAt: Date.now() });
  });

  // ICE server lookup (available to both signed-in users and guest viewers; no secret exposure)
  app.get('/api/webrtc/ice-servers', async (req: Request, res: Response) => {
    const caller = await resolveCallerOrGuest(req);
    if (!caller) {
      res.status(401).json({ error: '視聴IDが必要です。' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ iceServers: await getCloudflareIceServers() });
  });

  // Issue short-lived single-use SSE signaling ticket
  // - publisher: strictly requires verified Firebase Auth + broadcaster/admin role
  // - viewer: supports both signed-in users and login-free guests (capped at 15 concurrent viewers per booth)
  app.post('/api/webrtc/ticket', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { boothId?: unknown; role?: unknown; extraStun?: unknown };
    const boothId = sanitizeBoothId(body.boothId);
    const role = body.role === 'publisher' || body.role === 'viewer' ? body.role : null;
    const extraStun = typeof body.extraStun === 'string' ? body.extraStun : undefined;

    if (!boothId || !role) {
      res.status(400).json({ error: 'boothId または role が不正です。' });
      return;
    }

    let callerUid = '';
    if (role === 'publisher') {
      const authResult = await verifyCaller(req);
      if (!authResult) {
        res.status(401).json({ error: 'カメラ配信にはログインが必要です。' });
        return;
      }
      const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
      if (!pubAuth.allowed) {
        res.status(403).json({ error: 'カメラ配信権限がありません。' });
        return;
      }
      callerUid = authResult.decoded.uid;
    } else {
      const caller = await resolveCallerOrGuest(req);
      if (!caller) {
        res.status(401).json({ error: '視聴IDを確認できませんでした。ページを再読み込みしてください。' });
        return;
      }
      callerUid = caller.uid;

      const room = webrtcRooms.get(boothId);
      if (room) {
        const isAlreadyInRoom = Array.from(room.viewers.values()).some((v) => v.uid === callerUid);
        if (!isAlreadyInRoom && room.viewers.size >= MAX_VIEWERS_PER_BOOTH) {
          res.status(429).json({
            error: `このブースは満員です（同時閲覧上限${MAX_VIEWERS_PER_BOOTH}人）。しばらくお待ちください。`,
          });
          return;
        }
      }
    }

    // Fetch ICE credentials before starting the 30-second signaling ticket timer.
    const iceServers = await getCloudflareIceServers(extraStun);
    const ticket = crypto.randomBytes(24).toString('hex');
    const clientKey = `${role === 'publisher' ? 'pub' : 'view'}_${crypto.randomBytes(8).toString('hex')}`;
    webrtcTickets.set(ticket, {
      uid: callerUid,
      boothId,
      role,
      clientKey,
      expiresAt: Date.now() + WEBRTC_TICKET_TTL_MS,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ticket,
      clientKey,
      boothId,
      role,
      maxViewers: MAX_VIEWERS_PER_BOOTH,
      iceServers,
    });
  });

  // Single-use ticket SSE signaling channel
  app.get('/api/webrtc/stream', (req: Request, res: Response) => {
    const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    if (!rawTicket) {
      res.status(401).json({ error: 'シグナリングチケットが必要です。' });
      return;
    }
    const ticket = webrtcTickets.get(rawTicket);
    if (!ticket || ticket.expiresAt <= Date.now()) {
      webrtcTickets.delete(rawTicket);
      res.status(401).json({ error: 'チケットが無効または期限切れです。' });
      return;
    }
    // Single-use consumption
    webrtcTickets.delete(rawTicket);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const room = getOrCreateRoom(ticket.boothId);
    const now = Date.now();
    const client: WebRtcStreamClient = {
      uid: ticket.uid,
      clientKey: ticket.clientKey,
      res,
      lastSeenAt: now,
    };

    const ping = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(ping);
      }
    }, 10_000);

    if (ticket.role === 'publisher') {
      // Replace any previous stale publisher on this booth
      if (room.publisher) {
        try {
          sendSseEvent(room.publisher.res, { type: 'replaced', boothId: room.boothId });
          room.publisher.res.end();
        } catch {
          // ignore
        }
      }
      room.publisher = client;
      room.lastPublisherSeenAt = now;

      sendSseEvent(res, {
        type: 'ready',
        role: 'publisher',
        boothId: room.boothId,
        clientKey: ticket.clientKey,
        viewerKeys: Array.from(room.viewers.keys()),
        relayNeeded: room.relayViewers.size > 0,
        relayCount: room.relayViewers.size,
        pendingGuestJudgments: getPendingGuestJudgmentsForBooth(room.boothId),
        pendingAssistAlerts: getPendingAssistAlertsForBooth(room.boothId),
      });
      notifyRoomCameraStatus(room);

      req.on('close', () => {
        clearInterval(ping);
        teardownPublisher(
          room,
          'カメラ配信が切断されたため、安全のためSTOPを送信しプレイを中断しました。',
          ticket.clientKey
        );
      });
    } else {
      const alreadyViewing = Array.from(room.viewers.values()).some((v) => v.uid === ticket.uid);
      if (!alreadyViewing && room.viewers.size >= MAX_VIEWERS_PER_BOOTH) {
        sendSseEvent(res, {
          type: 'error',
          error: `このブースは満員です（同時閲覧上限${MAX_VIEWERS_PER_BOOTH}人）。`,
        });
        res.end();
        return;
      }
      room.viewers.set(ticket.clientKey, client);
      sendSseEvent(res, {
        type: 'ready',
        role: 'viewer',
        boothId: room.boothId,
        clientKey: ticket.clientKey,
        cameraOnline: room.publisher !== null,
        viewerCount: room.viewers.size,
      });

      if (room.publisher) {
        sendSseEvent(room.publisher.res, {
          type: 'viewer_joined',
          boothId: room.boothId,
          viewerKey: ticket.clientKey,
          viewerCount: room.viewers.size,
        });
      }

      req.on('close', () => {
        clearInterval(ping);
        room.viewers.delete(ticket.clientKey);
        const hadRelay = room.relayViewers.delete(ticket.clientKey);
        if (room.publisher) {
          sendSseEvent(room.publisher.res, {
            type: 'viewer_left',
            boothId: room.boothId,
            viewerKey: ticket.clientKey,
            viewerCount: room.viewers.size,
          });
          if (hadRelay) {
            notifyPublisherRelayState(room);
          }
        }
      });
    }
  });

  // Relay SDP Offer/Answer, ICE candidates, and publisher heartbeat
  app.post('/api/webrtc/signal', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      boothId?: unknown;
      role?: unknown;
      clientKey?: unknown;
      toKey?: unknown;
      type?: unknown;
      sdp?: unknown;
      candidate?: unknown;
    };

    const boothId = sanitizeBoothId(body.boothId);
    const role = body.role === 'publisher' || body.role === 'viewer' ? body.role : null;
    const clientKey = typeof body.clientKey === 'string' ? body.clientKey.trim() : '';
    const toKey = typeof body.toKey === 'string' ? body.toKey.trim() : '';
    const msgType = typeof body.type === 'string' ? body.type.trim() : '';

    if (!boothId || !role || !clientKey) {
      res.status(400).json({ error: 'シグナリングパラメータが不足しています。' });
      return;
    }

    const room = webrtcRooms.get(boothId);
    if (!room) {
      res.status(404).json({ error: '対象ブースのシグナリングルームがありません。' });
      return;
    }

    if (role === 'publisher') {
      const authResult = await verifyCaller(req);
      if (!authResult) {
        res.status(401).json({ error: '認証が必要です。' });
        return;
      }
      const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
      if (!pubAuth.allowed) {
        res.status(403).json({ error: 'カメラ配信権限がありません。' });
        return;
      }
      if (!room.publisher || room.publisher.uid !== authResult.decoded.uid || room.publisher.clientKey !== clientKey) {
        res.status(409).json({ error: '配信セッションが一致しません。' });
        return;
      }
      const now = Date.now();
      room.publisher.lastSeenAt = now;
      room.lastPublisherSeenAt = now;

      if (msgType === 'heartbeat') {
        res.json({ ok: true, viewerCount: room.viewers.size });
        return;
      }

      const targetViewer = room.viewers.get(toKey);
      if (!targetViewer) {
        res.status(404).json({ error: '視聴者が既に切断されています。' });
        return;
      }

      if (msgType === 'answer' && typeof body.sdp === 'string' && body.sdp.length <= 32_768) {
        sendSseEvent(targetViewer.res, {
          type: 'answer',
          boothId,
          fromKey: clientKey,
          sdp: body.sdp,
        });
        res.json({ ok: true });
        return;
      }

      if (msgType === 'ice' && typeof body.candidate === 'string' && body.candidate.length <= 4_096) {
        sendSseEvent(targetViewer.res, {
          type: 'ice',
          boothId,
          fromKey: clientKey,
          candidate: body.candidate,
        });
        res.json({ ok: true });
        return;
      }

      res.status(400).json({ error: '不正な配信シグナルです。' });
      return;
    }

    // Viewer role (signed-in users and login-free guests)
    const viewerCaller = await resolveCallerOrGuest(req);
    if (!viewerCaller) {
      res.status(401).json({ error: '視聴IDが必要です。' });
      return;
    }
    const viewer = room.viewers.get(clientKey);
    if (!viewer || viewer.uid !== viewerCaller.uid) {
      res.status(409).json({ error: '視聴セッションが一致しません。' });
      return;
    }
    viewer.lastSeenAt = Date.now();

    if (msgType === 'relay_release') {
      const removed = room.relayViewers.delete(clientKey);
      if (removed) {
        notifyPublisherRelayState(room);
      }
      res.json({ ok: true });
      return;
    }

    if (!room.publisher) {
      res.status(503).json({ error: 'カメラは現在配信停止中です。' });
      return;
    }

    if (msgType === 'relay_request') {
      room.relayViewers.add(clientKey);
      notifyPublisherRelayState(room);
      if (room.latestFrame && Date.now() - room.latestFrame.ts < 3500) {
        sendSseEvent(viewer.res, {
          type: 'relay_frame',
          boothId,
          ts: room.latestFrame.ts,
          seq: room.latestFrame.seq,
          data: room.latestFrame.base64,
        });
      }
      res.json({ ok: true, relayCount: room.relayViewers.size });
      return;
    }

    if (msgType === 'offer' && typeof body.sdp === 'string' && body.sdp.length <= 32_768) {
      sendSseEvent(room.publisher.res, {
        type: 'offer',
        boothId,
        fromKey: clientKey,
        sdp: body.sdp,
      });
      res.json({ ok: true });
      return;
    }

    if (msgType === 'ice' && typeof body.candidate === 'string' && body.candidate.length <= 4_096) {
      sendSseEvent(room.publisher.res, {
        type: 'ice',
        boothId,
        fromKey: clientKey,
        candidate: body.candidate,
      });
      res.json({ ok: true });
      return;
    }

    res.status(400).json({ error: '不正な視聴シグナルです。' });
  });

  // Authenticated live JPEG frame relay endpoint (used ONLY when WebRTC P2P cannot traverse NAT without TURN)
  app.post(
    '/api/camera/frame',
    express.raw({ type: 'image/jpeg', limit: '256kb' }),
    async (req: Request, res: Response) => {
      const authResult = await verifyCaller(req);
      if (!authResult) {
        res.status(401).json({ error: 'ログインが必要です。' });
        return;
      }
      const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
      if (!pubAuth.allowed) {
        res.status(403).json({ error: 'カメラ配信権限がありません。' });
        return;
      }
      const boothId = sanitizeBoothId(req.query.boothId);
      const clientKey = typeof req.query.clientKey === 'string' ? req.query.clientKey.trim() : '';
      if (!boothId || !clientKey) {
        res.status(400).json({ error: 'パラメータが不足しています。' });
        return;
      }
      const room = webrtcRooms.get(boothId);
      if (
        !room ||
        !room.publisher ||
        room.publisher.uid !== authResult.decoded.uid ||
        room.publisher.clientKey !== clientKey
      ) {
        res.status(409).json({ error: '配信セッションが一致しません。' });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 262_144) {
        res.status(400).json({ error: '不正な映像フレームです。' });
        return;
      }

      const now = Date.now();
      room.publisher.lastSeenAt = now;
      room.lastPublisherSeenAt = now;

      if (room.relayViewers.size === 0) {
        room.latestFrame = null;
        res.json({ ok: true, relayNeeded: false });
        return;
      }

      const base64 = req.body.toString('base64');
      room.frameSeq += 1;
      const frame: RelayFrame = { base64, ts: now, seq: room.frameSeq };
      room.latestFrame = frame;

      const payload = `data: ${JSON.stringify({
        type: 'relay_frame',
        boothId,
        ts: frame.ts,
        seq: frame.seq,
        data: frame.base64,
      })}\n\n`;

      for (const viewerKey of Array.from(room.relayViewers)) {
        const viewer = room.viewers.get(viewerKey);
        if (!viewer) {
          room.relayViewers.delete(viewerKey);
          continue;
        }
        // Drop frames for slow connections to avoid building up latency
        if (viewer.res.writableLength > 256_000) continue;
        try {
          viewer.res.write(payload);
        } catch {
          room.relayViewers.delete(viewerKey);
          room.viewers.delete(viewerKey);
        }
      }

      res.json({ ok: true, relayNeeded: room.relayViewers.size > 0, relayCount: room.relayViewers.size });
    }
  );

  // Explicit admin stop publisher endpoint (closes stream & triggers safety STOP if active)
  app.post('/api/webrtc/stop-publisher', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: 'カメラ配信停止の権限がありません。' });
      return;
    }
    const body = (req.body || {}) as { boothId?: unknown; clientKey?: unknown };
    const boothId = sanitizeBoothId(body.boothId);
    const clientKey = typeof body.clientKey === 'string' ? body.clientKey.trim() : undefined;
    if (!boothId) {
      res.status(400).json({ error: 'boothIdが不正です。' });
      return;
    }
    const room = webrtcRooms.get(boothId);
    if (room) {
      if (!pubAuth.isAdmin && room.publisher && room.publisher.uid !== authResult.decoded.uid) {
        res.status(403).json({ error: '他のユーザーの配信は停止できません。' });
        return;
      }
      teardownPublisher(
        room,
        'カメラ配信が停止されたため、安全のためSTOPを送信しプレイを中断しました。',
        clientKey
      );
    }
    res.json({ ok: true });
  });

  // ============================================================
  // GUEST WIN JUDGMENT & REFUND QUEUE (5-minute TTL, RAM only)
  // ============================================================
  app.post('/api/guest/judgment-request', (req: Request, res: Response) => {
    const guestId = sanitizeGuestId(req.headers['x-guest-id']);
    if (!guestId) {
      res.status(401).json({ error: 'ゲストIDが必要です。' });
      return;
    }
    const body = (req.body || {}) as {
      boothId?: unknown;
      boothCode?: unknown;
      boothName?: unknown;
      prizeId?: unknown;
      prizeName?: unknown;
      sessionId?: unknown;
      costCoins?: unknown;
      rewardPoints?: unknown;
      assistTriggered?: unknown;
      assistMode?: unknown;
      displayName?: unknown;
    };
    const boothId = sanitizeBoothId(body.boothId);
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 128) : '';
    if (!boothId || !sessionId) {
      res.status(400).json({ error: 'boothId または sessionId が不足しています。' });
      return;
    }
    const now = Date.now();
    pruneGuestJudgments(now);

    const id = `gj_${now}_${crypto.randomBytes(4).toString('hex')}`;
    const displayName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 32)
        : `ゲスト${guestId.slice(-4)}`;
    const costCoins = Math.max(0, Math.min(100_000, Math.round(Number(body.costCoins) || 0)));
    const rewardPoints = Math.max(0, Math.min(100_000, Math.round(Number(body.rewardPoints) || 0)));
    const assistTriggered = body.assistTriggered === true;
    const assistMode: 'guaranteed_win' | 'staff_move' | undefined =
      body.assistMode === 'staff_move'
        ? 'staff_move'
        : body.assistMode === 'guaranteed_win'
          ? 'guaranteed_win'
          : undefined;
    const prizeId = typeof body.prizeId === 'string' && body.prizeId.trim() ? body.prizeId.trim().slice(0, 64) : undefined;
    const record: GuestJudgmentRecord = {
      id,
      uid: guestId,
      displayName,
      boothId,
      boothCode: typeof body.boothCode === 'string' ? body.boothCode.trim().slice(0, 24) : '',
      boothName: typeof body.boothName === 'string' ? body.boothName.trim().slice(0, 80) : '',
      ...(prizeId ? { prizeId } : {}),
      prizeName: typeof body.prizeName === 'string' ? body.prizeName.trim().slice(0, 100) : '',
      sessionId,
      costCoins,
      rewardPoints,
      ...(assistTriggered ? { assistTriggered: true } : {}),
      ...(assistMode ? { assistMode } : {}),
      status: 'pending',
      createdAtMs: now,
      expiresAtMs: now + GUEST_JUDGMENT_TTL_MS,
    };
    guestJudgments.set(id, record);

    const room = webrtcRooms.get(boothId);
    if (room?.publisher) {
      sendSseEvent(room.publisher.res, {
        type: 'win_judgment_prompt',
        boothId,
        judgment: record,
      });
    }

    res.json({ ok: true, id, expiresAtMs: record.expiresAtMs });
  });

  app.get('/api/guest/win-awards', (req: Request, res: Response) => {
    const guestId = sanitizeGuestId(req.headers['x-guest-id']);
    if (!guestId) {
      res.status(401).json({ error: 'ゲストIDが必要です。' });
      return;
    }
    const now = Date.now();
    pruneGuestJudgments(now);
    const awards = (guestPendingAwards.get(guestId) || []).filter((a) => a.expiresAtMs > now);
    guestPendingAwards.delete(guestId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ awards });
  });

  // Broadcaster/Admin judgment endpoint for guest plays (won / lost / refund)
  app.post('/api/win-judgment', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: '獲得判定の権限がありません。' });
      return;
    }
    const body = (req.body || {}) as {
      judgmentId?: unknown;
      outcome?: unknown;
      won?: unknown;
      rewardPoints?: unknown;
      isFirstWinner2027?: unknown;
      rewardItem?: Record<string, unknown>;
      rewardCharacter?: Record<string, unknown>;
    };
    const judgmentId = typeof body.judgmentId === 'string' ? body.judgmentId.trim() : '';
    if (!judgmentId) {
      res.status(400).json({ error: 'judgmentId が不足しています。' });
      return;
    }
    const now = Date.now();
    pruneGuestJudgments(now);
    const record = guestJudgments.get(judgmentId);
    if (!record || record.status !== 'pending' || record.expiresAtMs <= now) {
      res.status(404).json({ error: '対象の判定データが見つからないか期限切れです。' });
      return;
    }

    const rawOutcome = typeof body.outcome === 'string' ? body.outcome.trim() : '';
    const outcome: 'won' | 'lost' | 'refund' =
      rawOutcome === 'won' || rawOutcome === 'lost' || rawOutcome === 'refund'
        ? rawOutcome
        : body.won === true
          ? 'won'
          : 'lost';

    // Delete immediately after resolution so judgment data never lingers
    guestJudgments.delete(judgmentId);

    const normalizeRarity = (r: unknown): 'common' | 'rare' | 'sr' | 'ssr' =>
      r === 'rare' || r === 'sr' || r === 'ssr' ? r : 'common';

    if (outcome === 'won') {
      const pts = Math.max(
        0,
        Math.min(100_000, Math.round(Number(body.rewardPoints ?? record.rewardPoints) || 0))
      );
      let rewardItem: GuestPendingAward['rewardItem'] = undefined;
      if (body.rewardItem && typeof body.rewardItem === 'object') {
        const ri = body.rewardItem;
        const itemId = typeof ri.itemId === 'string' ? ri.itemId.trim().slice(0, 64) : '';
        const name = typeof ri.name === 'string' ? ri.name.trim().slice(0, 80) : '';
        const effectId = typeof ri.effectId === 'string' ? ri.effectId.trim().slice(0, 64) : '';
        const effectKind = typeof ri.effectKind === 'string' ? ri.effectKind.trim().slice(0, 40) : '';
        if (itemId && name && effectId && effectKind) {
          rewardItem = {
            itemId,
            name,
            ...(typeof ri.imageUrl === 'string' && ri.imageUrl.trim() ? { imageUrl: ri.imageUrl.trim().slice(0, 500) } : {}),
            effectId,
            effectKind,
            effectValue: Math.max(0, Math.min(100_000, Number(ri.effectValue) || 0)),
            rarity: normalizeRarity(ri.rarity),
            ...(typeof ri.description === 'string' && ri.description.trim() ? { description: ri.description.trim().slice(0, 400) } : {}),
            ...(Array.isArray(ri.targetBoothIds)
              ? { targetBoothIds: ri.targetBoothIds.filter((x): x is string => typeof x === 'string').slice(0, 60) }
              : {}),
          };
        }
      }
      let rewardCharacter: GuestPendingAward['rewardCharacter'] = undefined;
      if (body.rewardCharacter && typeof body.rewardCharacter === 'object') {
        const rc = body.rewardCharacter;
        const characterId = typeof rc.characterId === 'string' ? rc.characterId.trim().slice(0, 64) : '';
        const name = typeof rc.name === 'string' ? rc.name.trim().slice(0, 80) : '';
        if (characterId && name) {
          rewardCharacter = {
            characterId,
            name,
            ...(typeof rc.series === 'string' && rc.series.trim() ? { series: rc.series.trim().slice(0, 60) } : {}),
            ...(typeof rc.imageUrl === 'string' && rc.imageUrl.trim() ? { imageUrl: rc.imageUrl.trim().slice(0, 500) } : {}),
            rarity: normalizeRarity(rc.rarity),
            ...(typeof rc.description === 'string' && rc.description.trim() ? { description: rc.description.trim().slice(0, 500) } : {}),
          };
        }
      }
      const isFirstWinner2027 = body.isFirstWinner2027 === true;
      const list = guestPendingAwards.get(record.uid) || [];
      list.push({
        id: `awd_${now}_${crypto.randomBytes(4).toString('hex')}`,
        type: 'win',
        sessionId: record.sessionId,
        boothId: record.boothId,
        ...(record.prizeId ? { prizeId: record.prizeId } : {}),
        points: pts,
        ...(isFirstWinner2027 ? { isFirstWinner2027: true } : {}),
        ...(rewardItem ? { rewardItem } : {}),
        ...(rewardCharacter ? { rewardCharacter } : {}),
        expiresAtMs: now + GUEST_JUDGMENT_TTL_MS,
      });
      guestPendingAwards.set(record.uid, list);
      releaseAssistLock(record.boothId, record.uid);
      res.json({ ok: true, outcome: 'won', rewardPoints: pts, isFirstWinner2027 });
      return;
    }

    if (outcome === 'refund') {
      const refundCoins = Math.max(0, Math.min(100_000, Math.round(record.costCoins || 0)));
      if (refundCoins > 0) {
        const list = guestPendingAwards.get(record.uid) || [];
        list.push({
          id: `rfd_${now}_${crypto.randomBytes(4).toString('hex')}`,
          type: 'refund',
          sessionId: record.sessionId,
          refundCoins,
          expiresAtMs: now + GUEST_JUDGMENT_TTL_MS,
        });
        guestPendingAwards.set(record.uid, list);
      }
      res.json({ ok: true, outcome: 'refund', refundCoins });
      return;
    }

    res.json({ ok: true, outcome: 'lost' });
  });

  // Broadcaster/Admin manual win award endpoint for guest support requests
  app.post('/api/guest/manual-win-award', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: '獲得確定の権限がありません。' });
      return;
    }
    const body = (req.body || {}) as {
      uid?: unknown;
      boothId?: unknown;
      prizeId?: unknown;
      sessionId?: unknown;
      points?: unknown;
      isFirstWinner2027?: unknown;
    };
    const guestId = sanitizeGuestId(body.uid);
    const boothId = sanitizeBoothId(body.boothId);
    if (!guestId || !boothId) {
      res.status(400).json({ error: 'uid または boothId が無効です。' });
      return;
    }
    const now = Date.now();
    pruneGuestJudgments(now);
    const pts = Math.max(0, Math.min(100_000, Math.round(Number(body.points) || 0)));
    const prizeId = typeof body.prizeId === 'string' && body.prizeId.trim() ? body.prizeId.trim().slice(0, 64) : undefined;
    const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim().slice(0, 128) : undefined;
    const isFirstWinner2027 = body.isFirstWinner2027 === true;
    const list = guestPendingAwards.get(guestId) || [];
    list.push({
      id: `mawd_${now}_${crypto.randomBytes(4).toString('hex')}`,
      type: 'win',
      ...(sessionId ? { sessionId } : {}),
      boothId,
      ...(prizeId ? { prizeId } : {}),
      points: pts,
      ...(isFirstWinner2027 ? { isFirstWinner2027: true } : {}),
      expiresAtMs: now + GUEST_JUDGMENT_TTL_MS,
    });
    guestPendingAwards.set(guestId, list);
    releaseAssistLock(boothId, guestId);
    res.json({ ok: true });
  });

  // ============================================================
  // BOOTH REAL-TIME CHAT (SSE room stream + signed-in/guest POST)
  // ============================================================
  app.get('/api/booths/:boothId/chat', (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    pruneBoothChat();
    const messages = boothChatMessages.get(boothId) || [];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ messages });
  });

  app.get('/api/booths/:boothId/chat/stream', (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    pruneBoothChat();
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clients = boothChatClients.get(boothId);
    if (!clients) {
      clients = new Set<Response>();
      boothChatClients.set(boothId, clients);
    }
    clients.add(res);

    const existingMessages = boothChatMessages.get(boothId) || [];
    sendSseEvent(res, {
      type: 'init',
      boothId,
      messages: existingMessages,
    });

    const keepAliveTimer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        // client disconnected
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAliveTimer);
      const roomClients = boothChatClients.get(boothId);
      if (roomClients) {
        roomClients.delete(res);
        if (roomClients.size === 0) {
          boothChatClients.delete(boothId);
        }
      }
    });
  });

  app.post('/api/booths/:boothId/chat', async (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }

    const authResult = await verifyCaller(req);
    const guestId = sanitizeGuestId(req.headers['x-guest-id']);
    let senderId = '';
    let isBroadcasterSender = false;
    if (authResult) {
      senderId = authResult.decoded.uid;
      try {
        const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
        isBroadcasterSender = pubAuth.allowed;
      } catch {
        isBroadcasterSender = false;
      }
    } else if (guestId) {
      senderId = guestId;
    } else {
      res.status(401).json({ error: '送信者情報が必要です。' });
      return;
    }

    const body = (req.body || {}) as { text?: unknown; displayName?: unknown };
    const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!text) {
      res.status(400).json({ error: 'メッセージを入力してください。' });
      return;
    }
    const rawName = typeof body.displayName === 'string' ? body.displayName.replace(/\s+/g, ' ').trim().slice(0, 32) : '';
    const displayName = rawName || (authResult ? 'プレイヤー' : `ゲスト${senderId.slice(-4)}`);

    const now = Date.now();
    const rateKey = `${boothId}:${senderId}`;
    const lastSent = boothChatLastSentAt.get(rateKey) || 0;
    if (now - lastSent < BOOTH_CHAT_COOLDOWN_MS) {
      res.status(429).json({ error: '少し待ってから送信してください。' });
      return;
    }
    boothChatLastSentAt.set(rateKey, now);

    const message: BoothChatMessageRecord = {
      id: `msg_${now}_${crypto.randomBytes(4).toString('hex')}`,
      boothId,
      senderId,
      displayName,
      text,
      ...(isBroadcasterSender ? { isBroadcaster: true } : {}),
      createdAtMs: now,
    };

    const current = boothChatMessages.get(boothId) || [];
    const next = [...current, message].slice(-BOOTH_CHAT_MAX_MESSAGES);
    boothChatMessages.set(boothId, next);

    const clients = boothChatClients.get(boothId);
    if (clients && clients.size > 0) {
      for (const clientRes of Array.from(clients)) {
        const ok = sendSseEvent(clientRes, { type: 'message', boothId, message });
        if (!ok) {
          clients.delete(clientRes);
        }
      }
      if (clients.size === 0) {
        boothChatClients.delete(boothId);
      }
    }

    res.json({ ok: true, message });
  });

  // ============================================================
  // BOOTH ASSIST ALERTS (staff_move & guaranteed_win visibility)
  // ============================================================
  app.post('/api/booths/:boothId/assist-alert', async (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }

    const authResult = await verifyCaller(req);
    const guestId = sanitizeGuestId(req.headers['x-guest-id']);
    let uid = '';
    let isGuest = false;
    if (authResult) {
      uid = authResult.decoded.uid;
    } else if (guestId) {
      uid = guestId;
      isGuest = true;
    } else {
      res.status(401).json({ error: 'ユーザー情報が必要です。' });
      return;
    }

    const body = (req.body || {}) as {
      boothCode?: unknown;
      boothName?: unknown;
      prizeId?: unknown;
      prizeName?: unknown;
      displayName?: unknown;
      assistMode?: unknown;
      assistCount?: unknown;
      assistTargetCount?: unknown;
    };
    const prizeId =
      typeof body.prizeId === 'string' && body.prizeId.trim()
        ? body.prizeId.trim().slice(0, 64)
        : undefined;
    const assistMode: 'guaranteed_win' | 'staff_move' =
      body.assistMode === 'staff_move' ? 'staff_move' : 'guaranteed_win';
    const assistCount = Math.max(0, Math.min(1000, Math.round(Number(body.assistCount) || 0)));
    const assistTargetCount = Math.max(1, Math.min(1000, Math.round(Number(body.assistTargetCount) || 1)));
    const rawName =
      typeof body.displayName === 'string'
        ? body.displayName.replace(/\s+/g, ' ').trim().slice(0, 32)
        : '';
    const displayName = rawName || (isGuest ? `ゲスト${uid.slice(-4)}` : 'プレイヤー');

    const now = Date.now();
    pruneAssistAlerts(now);

    for (const existing of assistAlerts.values()) {
      if (
        existing.boothId === boothId &&
        existing.uid === uid &&
        (existing.prizeId || '') === (prizeId || '') &&
        existing.assistMode === assistMode &&
        existing.status === 'pending' &&
        existing.expiresAtMs > now
      ) {
        existing.assistCount = assistCount;
        existing.expiresAtMs = now + ASSIST_ALERT_TTL_MS;
        const room = webrtcRooms.get(boothId);
        if (room?.publisher) {
          sendSseEvent(room.publisher.res, { type: 'assist_alert', boothId, alert: existing });
        }
        res.json({ ok: true, alert: existing, deduped: true });
        return;
      }
    }

    const alert: AssistAlertRecord = {
      id: `ast_${now}_${crypto.randomBytes(4).toString('hex')}`,
      boothId,
      boothCode: typeof body.boothCode === 'string' ? body.boothCode.trim().slice(0, 24) : '',
      boothName: typeof body.boothName === 'string' ? body.boothName.trim().slice(0, 80) : '',
      ...(prizeId ? { prizeId } : {}),
      prizeName: typeof body.prizeName === 'string' ? body.prizeName.trim().slice(0, 100) : '',
      uid,
      displayName,
      isGuest,
      assistMode,
      assistCount,
      assistTargetCount,
      status: 'pending',
      createdAtMs: now,
      expiresAtMs: now + ASSIST_ALERT_TTL_MS,
    };
    assistAlerts.set(alert.id, alert);

    // Reserve booth exclusively for this player until the prize is won
    const existingLock = getActiveAssistLock(boothId, now);
    let exclusiveLock = existingLock;
    if (!existingLock || existingLock.uid === uid) {
      exclusiveLock = {
        boothId,
        ...(prizeId ? { prizeId } : {}),
        uid,
        displayName,
        isGuest,
        assistMode,
        createdAtMs: existingLock?.createdAtMs ?? now,
        updatedAtMs: now,
        expiresAtMs: now + ASSIST_LOCK_TTL_MS,
      };
      assistExclusiveLocks.set(boothId, exclusiveLock);
    }

    const room = webrtcRooms.get(boothId);
    if (room?.publisher) {
      sendSseEvent(room.publisher.res, { type: 'assist_alert', boothId, alert });
    }

    res.json({ ok: true, alert, exclusiveLock });
  });

  app.get('/api/booths/:boothId/assist-alerts', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: '配信アカウント権限が必要です。' });
      return;
    }
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ alerts: getPendingAssistAlertsForBooth(boothId) });
  });

  app.post('/api/booths/:boothId/assist-alerts/:alertId/resolve', async (req: Request, res: Response) => {
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: '配信アカウント権限が必要です。' });
      return;
    }
    const boothId = sanitizeBoothId(req.params.boothId);
    const alertId = typeof req.params.alertId === 'string' ? req.params.alertId.trim().slice(0, 80) : '';
    const record = assistAlerts.get(alertId);
    if (!record || record.boothId !== boothId) {
      res.json({ ok: true, alreadyResolved: true });
      return;
    }
    record.status = 'done';
    assistAlerts.delete(alertId);

    res.json({ ok: true, alert: record });
  });

  // Public non-PII live booth status (assist exclusive lock + active staff-call notices)
  app.get('/api/booths/:boothId/live-status', (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    const now = Date.now();
    const lock = getActiveAssistLock(boothId, now);
    const notices = getActiveSupportNotices(boothId, now).map((n) => ({
      id: n.id,
      boothId: n.boothId,
      uid: n.uid,
      displayName: n.displayName,
      type: n.type,
      createdAtMs: n.createdAtMs,
      expiresAtMs: n.expiresAtMs,
    }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      exclusiveLock: lock
        ? {
            boothId: lock.boothId,
            prizeId: lock.prizeId,
            uid: lock.uid,
            displayName: lock.displayName,
            isGuest: lock.isGuest,
            assistMode: lock.assistMode,
            createdAtMs: lock.createdAtMs,
            updatedAtMs: lock.updatedAtMs,
            expiresAtMs: lock.expiresAtMs,
          }
        : null,
      supportNotices: notices,
      updatedAt: now,
    });
  });

  // Release assist exclusive lock (called on win or manual staff rescue)
  app.post('/api/booths/:boothId/assist-lock/release', async (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    const body = (req.body || {}) as { uid?: unknown };
    const targetUid = typeof body.uid === 'string' && body.uid.trim() ? body.uid.trim() : undefined;

    if (!pubAuth.allowed) {
      res.status(403).json({ error: '配信アカウントまたは管理者権限が必要です。' });
      return;
    }
    const released = releaseAssistLock(boothId, targetUid);
    res.json({ ok: true, released });
  });

  // Broadcast live staff-call notice to everyone viewing the booth (signed-in or guest)
  app.post('/api/booths/:boothId/support-notice', async (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    const authResult = await verifyCaller(req);
    const guestId = authResult ? null : sanitizeGuestId(req.headers['x-guest-id']);
    if (!authResult && !guestId) {
      res.status(401).json({ error: 'ログインまたはゲストIDが必要です。' });
      return;
    }
    const callerUid = authResult ? authResult.decoded.uid : (guestId as string);
    const body = (req.body || {}) as { type?: unknown; displayName?: unknown };
    const rawType = typeof body.type === 'string' ? body.type.trim() : '';
    if (rawType !== 'reset_position' && rawType !== 'malfunction' && rawType !== 'win_judgment') {
      res.status(400).json({ error: '依頼種別が不正です。' });
      return;
    }
    const rawName =
      typeof body.displayName === 'string'
        ? body.displayName.replace(/\s+/g, ' ').trim().slice(0, 32)
        : '';
    const displayName = rawName || 'プレイヤー';
    const now = Date.now();
    const current = getActiveSupportNotices(boothId, now).filter(
      (n) => !(n.uid === callerUid && n.type === rawType)
    );
    const notice: BoothSupportNoticeRecord = {
      id: `supn_${now}_${crypto.randomBytes(3).toString('hex')}`,
      boothId,
      uid: callerUid,
      displayName,
      type: rawType,
      createdAtMs: now,
      expiresAtMs: now + SUPPORT_NOTICE_TTL_MS,
    };
    const next = [...current, notice].slice(-SUPPORT_NOTICE_MAX_PER_BOOTH);
    boothSupportNotices.set(boothId, next);
    res.json({ ok: true, notice });
  });

  // Clear staff-call notice when broadcaster/admin resolves the support request
  app.post('/api/booths/:boothId/support-notice/resolve', async (req: Request, res: Response) => {
    const boothId = sanitizeBoothId(req.params.boothId);
    if (!boothId) {
      res.status(400).json({ error: 'boothId が無効です。' });
      return;
    }
    const authResult = await verifyCaller(req);
    if (!authResult) {
      res.status(401).json({ error: 'ログインが必要です。' });
      return;
    }
    const pubAuth = await checkIsBroadcaster(authResult.decoded, authResult.idToken);
    if (!pubAuth.allowed) {
      res.status(403).json({ error: '配信アカウント権限が必要です。' });
      return;
    }
    const body = (req.body || {}) as { uid?: unknown; type?: unknown };
    const targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
    const targetType = typeof body.type === 'string' ? body.type.trim() : '';
    const current = getActiveSupportNotices(boothId);
    const next = current.filter((n) => {
      if (targetUid && n.uid !== targetUid) return true;
      if (targetType && n.type !== targetType) return true;
      return false;
    });
    if (next.length === 0) {
      boothSupportNotices.delete(boothId);
    } else {
      boothSupportNotices.set(boothId, next);
    }
    res.json({ ok: true });
  });

  // Connect to EMQX Cloud once server boots (only if Secrets configured)
  connectServerMqtt();

  // Vite dev middleware or static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`LUCKY ONLINE server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
