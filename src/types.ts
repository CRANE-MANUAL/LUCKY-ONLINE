import { Timestamp } from 'firebase/firestore';

export type BoothStatus = 'active' | 'stopped' | 'maintenance';
export type PlayResult = 'playing' | 'completed' | 'won' | 'cancelled' | 'emergency_stopped';
export type CoinTxType = 'consume' | 'grant' | 'refund' | 'adjust';
export type NoticeCategory = 'info' | 'event' | 'maintenance' | 'prize';
export type SupportRequestType = 'reset_position' | 'malfunction' | 'win_judgment';
export type SupportRequestStatus = 'unread' | 'checking' | 'delayed' | 'resolved' | 'open' | 'dismissed';
export type WinJudgmentStatus = 'pending' | 'won' | 'lost' | 'refunded';

export type RouteId =
  | 'home'
  | 'booths'
  | 'play'
  | 'mypage'
  | 'play_history'
  | 'coin_history'
  | 'notices'
  | 'ranking'
  | 'support'
  | 'terms'
  | 'privacy'
  | 'admin'
  | 'camera'
  | 'win'
  | 'login';

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  shortId: string;
  coins: number;
  freeCoins: number;
  paidCoins: number;
  tickets: number;
  totalPlays: number;
  totalWins: number;
  rewardPoints?: number;
  totalWonPoints?: number;
  lastRefundedPlayId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  totalWins: number;
  totalWonPoints: number;
  updatedAt?: Timestamp;
}

export interface Booth {
  id: string;
  code: string;
  name: string;
  category?: string;
  status: BoothStatus;
  emergencyStopped: boolean;
  priceCoins: number;
  prizeId?: string;
  prizeName?: string;
  prizeImageUrl?: string;
  prizeDescription?: string;
  mqttTopicPrefix: string;
  maxMoveMs: number;
  turnTimeSec: number;
  currentPlayerId?: string | null;
  currentPlayerName?: string | null;
  currentSessionId?: string | null;
  turnExpiresAt?: number | null;
  queueCount: number;
  esp32Online: boolean;
  esp32LastSeenAt?: number | null;
  cameraOnline: boolean;
  cameraLastSeenAt?: number | null;
  playRule?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface QueueEntry {
  uid: string;
  displayName: string;
  joinedAt?: Timestamp;
  joinedAtMs: number;
}

export interface Prize {
  id: string;
  title: string;
  category: string;
  sizeText?: string;
  imageUrl?: string;
  stock: number;
  description?: string;
  boothId?: string;
  priceCoins?: number;
  winRewardPoints?: number;
  isNew: boolean;
  isFeatured: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PlayHistory {
  id: string;
  uid: string;
  boothId: string;
  boothCode?: string;
  boothName: string;
  prizeName?: string;
  costCoins: number;
  result: PlayResult;
  sessionId: string;
  latencyMs?: number | null;
  rightMoveMs: number;
  depthMoveMs: number;
  startedAt?: Timestamp;
  endedAt?: Timestamp | null;
  expiresAt?: Timestamp;
}

export interface CoinHistory {
  id: string;
  uid: string;
  type: CoinTxType;
  amount: number;
  balanceAfter: number;
  reason: string;
  orderCode: string;
  boothId?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
}

export interface Notice {
  id: string;
  title: string;
  category: NoticeCategory;
  body: string;
  published: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SupportRequest {
  id: string;
  uid: string;
  displayName: string;
  boothId: string;
  boothCode?: string;
  boothName: string;
  prizeName?: string;
  sessionId?: string | null;
  historyId?: string | null;
  type: SupportRequestType;
  note?: string;
  status: SupportRequestStatus;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WinJudgment {
  id: string;
  uid: string;
  isGuest?: boolean;
  displayName: string;
  boothId: string;
  boothCode?: string;
  boothName: string;
  prizeId?: string;
  prizeName?: string;
  sessionId: string;
  historyId?: string | null;
  costCoins?: number;
  rewardPoints: number;
  status: WinJudgmentStatus;
  judgedByUid?: string | null;
  createdAt?: Timestamp;
  judgedAt?: Timestamp | null;
  expiresAt?: Timestamp;
}

export interface GlobalSettings {
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  mqttBrokerWssUrl?: string;
  mqttTopicRoot?: string;
  stunUrls?: string;
  defaultTurnTimeSec: number;
  defaultMaxMoveMs: number;
  winRewardPoints?: number;
  updatedAt?: Timestamp;
}

export interface MqttCredentials {
  brokerWssUrl: string;
  username: string;
  password: string;
}

export interface Esp32Telemetry {
  online: boolean;
  lastSeenAt: number | null;
  rttMs: number | null;
  relays: number[];
  rssi: number | null;
  lastSeq: number | null;
  emergencyStopped: boolean;
  rawStatus?: string;
}

export type CraneCommandType =
  | 'RIGHT_ON'
  | 'RIGHT_OFF'
  | 'DEPTH_ON'
  | 'DEPTH_OFF'
  | 'DROP'
  | 'STOP_ALL'
  | 'RELAY_TEST'
  | 'PING';

export interface CraneCommandPayload {
  boothId: string;
  sessionId: string;
  uid: string;
  cmd: CraneCommandType;
  seq: number;
  ts: number;
  exp: number;
  maxMs: number;
  channel?: number;
  durationMs?: number;
}
