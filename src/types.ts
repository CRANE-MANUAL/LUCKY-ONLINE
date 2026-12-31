import { Timestamp } from 'firebase/firestore';

export type BoothStatus = 'active' | 'stopped' | 'maintenance';
export type PlayResult = 'playing' | 'completed' | 'won' | 'cancelled' | 'emergency_stopped';
export type CoinTxType = 'consume' | 'grant' | 'refund' | 'adjust';
export type NoticeCategory = 'info' | 'event' | 'maintenance' | 'prize';
export type SupportRequestType = 'reset_position' | 'malfunction' | 'win_judgment';
export type SupportRequestStatus = 'unread' | 'checking' | 'delayed' | 'resolved' | 'open' | 'dismissed';
export type WinJudgmentStatus = 'pending' | 'won' | 'lost' | 'refunded';
export type AssistMode = 'guaranteed_win' | 'staff_move';
export type ItemRarity = 'common' | 'rare' | 'sr' | 'ssr';
export type PrizeType = 'physical' | 'item' | 'character';

export type RouteId =
  | 'home'
  | 'booths'
  | 'play'
  | 'mypage'
  | 'items'
  | 'pokedex'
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
  usedInventoryId?: string;
  lastLoginBonusDate?: string;
  lastCompensationId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GuestProfile {
  uid: string;
  displayName: string;
  coins: number;
  freeCoins: number;
  paidCoins: number;
  tickets: number;
  totalPlays: number;
  totalWins: number;
  totalWonPoints: number;
  lastCompensationId?: string;
  lastSeenAt?: number;
  updatedAt?: Timestamp;
}

export interface GuestGrant {
  id: string;
  guestId: string;
  kind: 'free' | 'paid';
  amount: number;
  reason: string;
  orderCode: string;
  createdByUid: string;
  createdAt?: Timestamp;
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
  restocking?: boolean;
  restockingAt?: number | null;
  priceCoins: number;
  prizeId?: string;
  prizeName?: string;
  prizeImageUrl?: string;
  prizeDescription?: string;
  mqttTopicPrefix: string;
  maxMoveMs: number;
  turnTimeSec: number;
  maxConsecutivePlays?: number;
  assistTargetCount?: number;
  assistMode?: AssistMode;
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
  winRewardPoints?: number | null;
  winRewardPointsMax?: number | null;
  prizeType?: PrizeType;
  rewardItemId?: string | null;
  rewardCharacterId?: string | null;
  isNew: boolean;
  isFeatured: boolean;
  isOtoshidama?: boolean;
  winVideoUrl?: string;
  sortOrder?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ItemDefinition {
  id: string;
  name: string;
  imageUrl?: string;
  effectId: string;
  effectKind: string;
  effectValue: number;
  rarity: ItemRarity;
  description?: string;
  targetBoothIds?: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CharacterDefinition {
  id: string;
  name: string;
  series?: string;
  imageUrl?: string;
  rarity: ItemRarity;
  description?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InventoryItem {
  itemId: string;
  name: string;
  imageUrl?: string;
  effectId: string;
  effectKind: string;
  effectValue: number;
  rarity: ItemRarity;
  description?: string;
  targetBoothIds?: string[];
  quantity: number;
  updatedAt?: Timestamp;
}

export interface PokedexEntry {
  characterId: string;
  name: string;
  series?: string;
  imageUrl?: string;
  rarity: ItemRarity;
  description?: string;
  obtainCount: number;
  firstObtainedAt?: Timestamp;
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
  prizeId?: string;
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
  assistTriggered?: boolean;
  assistMode?: AssistMode;
  status: WinJudgmentStatus;
  judgedByUid?: string | null;
  createdAt?: Timestamp;
  judgedAt?: Timestamp | null;
  expiresAt?: Timestamp;
}

export interface AssistProgress {
  uid: string;
  boothId: string;
  prizeId?: string;
  count: number;
  lastHistoryId?: string;
  updatedAt?: Timestamp;
}

export interface AssistAlert {
  id: string;
  boothId: string;
  boothCode?: string;
  boothName?: string;
  prizeId?: string;
  prizeName?: string;
  uid: string;
  displayName: string;
  isGuest: boolean;
  assistMode: AssistMode;
  assistCount: number;
  assistTargetCount: number;
  status: 'pending' | 'done';
  createdAtMs: number;
  expiresAtMs: number;
}

export interface AssistExclusiveLock {
  boothId: string;
  prizeId?: string;
  uid: string;
  displayName: string;
  isGuest: boolean;
  assistMode: AssistMode;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

export interface BoothSupportNotice {
  id: string;
  boothId: string;
  uid: string;
  displayName: string;
  type: SupportRequestType;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface BoothChatMessage {
  id: string;
  boothId: string;
  senderId: string;
  displayName: string;
  text: string;
  isBroadcaster?: boolean;
  createdAtMs: number;
}

export interface GlobalSettings {
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  registrationClosed?: boolean;
  mqttBrokerWssUrl?: string;
  mqttTopicRoot?: string;
  stunUrls?: string;
  defaultTurnTimeSec: number;
  defaultMaxMoveMs: number;
  winRewardPoints?: number;
  siteTheme?: string;
  themeBannerTitle?: string;
  themeBannerSubtitle?: string;
  newYearFireworksEnabled?: boolean;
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
