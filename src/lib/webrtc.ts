import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { apiUrl } from './api';
import { auth, db } from './firebase';
import { loadGuestState } from './guestStore';
import { AssistAlert, AssistMode } from '../types';

export type WebRtcStatus =
  | 'idle'
  | 'waiting'
  | 'offline'
  | 'connecting'
  | 'reconnecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type WebRtcQualityTier = 'high' | 'medium' | 'low';

export interface WebRtcStats {
  status: WebRtcStatus;
  rttMs: number | null;
  fps: number | null;
  width?: number | null;
  height?: number | null;
  bitrateKbps?: number | null;
  viewerCount?: number;
  qualityTier?: WebRtcQualityTier;
  cameraOnline?: boolean;
  mode?: 'webrtc' | 'relay';
  error?: string;
}

export interface WebRtcSessionHandle {
  stop: () => void;
}

export interface WebRtcPublisherHandle extends WebRtcSessionHandle {
  replaceStream: (nextStream: MediaStream) => Promise<void>;
}

export interface GuestJudgmentPrompt {
  id: string;
  uid: string;
  displayName: string;
  boothId: string;
  boothCode: string;
  boothName: string;
  prizeId?: string;
  prizeName: string;
  sessionId: string;
  costCoins?: number;
  rewardPoints: number;
  assistTriggered?: boolean;
  assistMode?: AssistMode;
  status: 'pending' | 'won' | 'lost' | 'refunded';
  createdAtMs: number;
  expiresAtMs: number;
}

interface TicketResponse {
  ticket: string;
  clientKey: string;
  boothId: string;
  role: 'publisher' | 'viewer';
  maxViewers?: number;
  iceServers: RTCIceServer[];
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

class ServerSignalingUnavailableError extends Error {
  status: number;
  constructor(status: number) {
    super(`サーバーシグナリングが利用できません (${status})`);
    this.name = 'ServerSignalingUnavailableError';
    this.status = status;
  }
}

function parseClientIceServers(stunUrlsText?: string): RTCIceServer[] {
  const urls: string[] = [];
  if (stunUrlsText) {
    for (const raw of stunUrlsText.split(/[,\n]+/)) {
      const u = raw.trim();
      if (u && (u.startsWith('stun:') || u.startsWith('stuns:'))) {
        urls.push(u);
      }
    }
  }
  if (urls.length === 0) {
    return DEFAULT_ICE_SERVERS;
  }
  return urls.map((u) => ({ urls: u }));
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

const QUALITY_PROFILES: Record<
  WebRtcQualityTier,
  { maxBitrate: number; maxFramerate: number; scaleResolutionDownBy: number }
> = {
  high: { maxBitrate: 1_800_000, maxFramerate: 30, scaleResolutionDownBy: 1.0 },
  medium: { maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1.5 },
  low: { maxBitrate: 450_000, maxFramerate: 15, scaleResolutionDownBy: 2.0 },
};

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('ログインが必要です。');
  return user.getIdToken();
}

async function getViewerAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  }
  return { 'X-Guest-Id': loadGuestState().uid };
}

class BoothFullError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoothFullError';
  }
}

async function requestSignalingTicket(
  boothId: string,
  role: 'publisher' | 'viewer',
  extraStun?: string
): Promise<TicketResponse> {
  const authHeaders =
    role === 'publisher'
      ? { Authorization: `Bearer ${await getIdToken()}` }
      : await getViewerAuthHeaders();
  const res = await fetch(apiUrl('/api/webrtc/ticket'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      boothId,
      role,
      ...(extraStun ? { extraStun } : {}),
    }),
  });
  if (res.status === 404 || res.status === 405) {
    throw new ServerSignalingUnavailableError(res.status);
  }
  const json = (await res.json().catch(() => ({}))) as Partial<TicketResponse> & { error?: string };
  if (res.status === 429) {
    throw new BoothFullError(json.error || 'このブースは満員です（同時閲覧上限15人）。しばらくお待ちください。');
  }
  if (!res.ok || !json.ticket || !json.clientKey) {
    throw new Error(json.error || `シグナリング認証に失敗しました (${res.status})`);
  }
  return {
    ticket: json.ticket,
    clientKey: json.clientKey,
    boothId: json.boothId || boothId,
    role: json.role || role,
    maxViewers: typeof json.maxViewers === 'number' ? json.maxViewers : undefined,
    iceServers: Array.isArray(json.iceServers) && json.iceServers.length > 0 ? json.iceServers : DEFAULT_ICE_SERVERS,
  };
}

async function postSignal(payload: Record<string, unknown>): Promise<{ ok: boolean; status: number; viewerCount?: number; error?: string }> {
  try {
    const authHeaders =
      payload.role === 'viewer'
        ? await getViewerAuthHeaders()
        : { Authorization: `Bearer ${await getIdToken()}` };
    const res = await fetch(apiUrl('/api/webrtc/signal'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; viewerCount?: number; error?: string };
    return {
      ok: res.ok && Boolean(json.ok),
      status: res.status,
      viewerCount: typeof json.viewerCount === 'number' ? json.viewerCount : undefined,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : '通信エラー',
    };
  }
}

/**
 * Legacy-friendly getUserMedia helper (STRICTLY audio: false, defaults to 1280x720@30fps).
 * Falls back gracefully on older Android browsers/cameras that reject 720p constraints.
 */
export async function acquireCameraStream(
  facingMode: 'environment' | 'user',
  preferredResolution: '720p' | '480p' = '720p'
): Promise<MediaStream> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new Error('このブラウザはカメラ取得（getUserMedia）に対応していません。HTTPS環境および最新ブラウザをご利用ください。');
  }

  const attempts: MediaStreamConstraints[] =
    preferredResolution === '720p'
      ? [
          {
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280, max: 1280 },
              height: { ideal: 720, max: 720 },
              frameRate: { ideal: 30, max: 30 },
            },
          },
          {
            audio: false,
            video: {
              facingMode: facingMode,
              width: { ideal: 960 },
              height: { ideal: 540 },
              frameRate: { ideal: 30 },
            },
          },
          {
            audio: false,
            video: {
              facingMode: facingMode,
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 24 },
            },
          },
          {
            audio: false,
            video: { facingMode },
          },
        ]
      : [
          {
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 640, max: 640 },
              height: { ideal: 480, max: 480 },
              frameRate: { ideal: 30, max: 30 },
            },
          },
          {
            audio: false,
            video: { facingMode },
          },
        ];

  let lastErr: unknown = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = stream.getVideoTracks()[0];
      if (track && 'contentHint' in track) {
        try {
          track.contentHint = 'motion';
        } catch {
          // unsupported on older browsers
        }
      }
      return stream;
    } catch (err) {
      lastErr = err;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : 'カメラの起動に失敗しました。';
  throw new Error(msg);
}

async function applySenderQuality(sender: RTCRtpSender | undefined, tier: WebRtcQualityTier): Promise<void> {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }
  const profile = QUALITY_PROFILES[tier];
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = profile.maxBitrate;
    params.encodings[0].maxFramerate = profile.maxFramerate;
    params.encodings[0].scaleResolutionDownBy = profile.scaleResolutionDownBy;
    if ('degradationPreference' in params) {
      (params as { degradationPreference?: string }).degradationPreference = 'maintain-framerate';
    }
    await sender.setParameters(params);
  } catch {
    // older Android Chromium may reject dynamic setParameters fields
  }
}

/**
 * Admin-only Android smartphone WebRTC publisher using existing Express server signaling.
 * - No microphone (audio: false)
 * - Default 1280x720@30fps with adaptive quality control
 * - Live front/back camera switching via replaceTrack
 * - Automatic signaling reconnection
 */
export function startCameraPublisher(params: {
  boothId: string;
  stream: MediaStream;
  previewVideoEl?: HTMLVideoElement | null;
  stunUrlsText?: string;
  adaptiveQuality?: boolean;
  onStats: (stats: WebRtcStats) => void;
  onGuestJudgment?: (judgment: GuestJudgmentPrompt) => void;
  onGuestJudgmentsSync?: (judgments: GuestJudgmentPrompt[]) => void;
  onAssistAlert?: (alert: AssistAlert) => void;
  onAssistAlertsSync?: (alerts: AssistAlert[]) => void;
}): WebRtcPublisherHandle {
  const {
    boothId,
    previewVideoEl,
    stunUrlsText,
    adaptiveQuality = true,
    onStats,
    onGuestJudgment,
    onGuestJudgmentsSync,
    onAssistAlert,
    onAssistAlertsSync,
  } = params;
  let currentStream = params.stream;
  let stopped = false;
  let es: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let reconnectAttempts = 0;
  let heartbeatTimer: number | null = null;
  let relayTimer: number | null = null;
  let relayNeeded = false;
  let relayCount = 0;
  let relayInFlight = false;
  let relayCanvas: HTMLCanvasElement | null = null;
  let cachedToken: { token: string; fetchedAt: number } | null = null;
  let clientKey: string | null = null;
  let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  let currentTier: WebRtcQualityTier = 'high';
  let goodStreak = 0;
  let lastBytesSent = 0;
  let lastStatsAt = 0;
  let signalingMode: 'server' | 'firestore' = 'server';
  let fsUnsubSignals: (() => void) | null = null;
  const fsProcessedIds = new Set<string>();
  const fsSentSignalIds = new Set<string>();
  const earlyIceBySession = new Map<string, RTCIceCandidateInit[]>();

  interface PeerState {
    pc: RTCPeerConnection;
    sender?: RTCRtpSender;
    pendingIce: RTCIceCandidateInit[];
  }
  const peers = new Map<string, PeerState>();

  const closeAllPeers = () => {
    for (const p of peers.values()) {
      try {
        p.pc.close();
      } catch {
        // ignore
      }
    }
    peers.clear();
  };

  const closePeer = (viewerKey: string) => {
    const p = peers.get(viewerKey);
    if (!p) return;
    try {
      p.pc.close();
    } catch {
      // ignore
    }
    peers.delete(viewerKey);
  };

  const getTrackDimensions = () => {
    const settings = currentStream.getVideoTracks()[0]?.getSettings?.();
    return {
      width: typeof settings?.width === 'number' ? settings.width : null,
      height: typeof settings?.height === 'number' ? settings.height : null,
    };
  };

  const getCachedToken = async (): Promise<string | null> => {
    const now = Date.now();
    if (cachedToken && now - cachedToken.fetchedAt < 240_000) {
      return cachedToken.token;
    }
    try {
      const token = await getIdToken();
      cachedToken = { token, fetchedAt: now };
      return token;
    } catch {
      return null;
    }
  };

  const stopRelayLoop = () => {
    if (relayTimer !== null) {
      window.clearInterval(relayTimer);
      relayTimer = null;
    }
    relayInFlight = false;
  };

  const pushRelayFrame = async () => {
    if (stopped || !relayNeeded || relayInFlight || signalingMode !== 'server' || !clientKey) {
      return;
    }
    const videoEl = previewVideoEl;
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return;
    }
    relayInFlight = true;
    try {
      const targetWidth = Math.min(640, videoEl.videoWidth);
      const targetHeight = Math.max(1, Math.round((videoEl.videoHeight * targetWidth) / videoEl.videoWidth));
      if (!relayCanvas) {
        relayCanvas = document.createElement('canvas');
      }
      if (relayCanvas.width !== targetWidth) relayCanvas.width = targetWidth;
      if (relayCanvas.height !== targetHeight) relayCanvas.height = targetHeight;
      const ctx = relayCanvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);

      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          relayCanvas!.toBlob((b) => resolve(b), 'image/jpeg', 0.56);
        } catch {
          resolve(null);
        }
      });
      if (!blob || blob.size === 0 || blob.size > 240_000 || stopped || !relayNeeded) return;

      const token = await getCachedToken();
      if (!token || !clientKey || stopped) return;

      const res = await fetch(
        apiUrl(`/api/camera/frame?boothId=${encodeURIComponent(boothId)}&clientKey=${encodeURIComponent(clientKey)}`),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'image/jpeg',
            Authorization: `Bearer ${token}`,
          },
          body: blob,
        }
      );
      if (res.status === 401) {
        cachedToken = null;
      } else if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { relayNeeded?: boolean };
        if (json.relayNeeded === false) {
          relayNeeded = false;
          relayCount = 0;
          stopRelayLoop();
        }
      }
    } catch {
      // ignore transient upload errors
    } finally {
      relayInFlight = false;
    }
  };

  const syncRelayLoop = (needed: boolean, count?: number) => {
    relayNeeded = needed;
    if (typeof count === 'number') relayCount = count;
    if (needed && !stopped && signalingMode === 'server') {
      if (relayTimer === null) {
        void pushRelayFrame();
        relayTimer = window.setInterval(() => {
          void pushRelayFrame();
        }, 125);
      }
      onStats({
        status: 'connected',
        rttMs: null,
        fps: 8,
        ...getTrackDimensions(),
        viewerCount: Math.max(peers.size, relayCount),
        qualityTier: currentTier,
        cameraOnline: true,
        mode: 'relay',
      });
    } else {
      stopRelayLoop();
    }
  };

  const scheduleReconnect = (reason: string) => {
    if (stopped) return;
    stopRelayLoop();
    if (es) {
      es.close();
      es = null;
    }
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    reconnectAttempts += 1;
    const delayMs = Math.min(5000, 1500 * reconnectAttempts);
    onStats({
      status: 'reconnecting',
      rttMs: null,
      fps: null,
      ...getTrackDimensions(),
      viewerCount: peers.size,
      qualityTier: currentTier,
      cameraOnline: false,
      error: reason,
    });
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      connect();
    }, delayMs);
  };

  const ensurePeer = (viewerKey: string): PeerState => {
    const existing = peers.get(viewerKey);
    if (existing) {
      try {
        existing.pc.close();
      } catch {
        // ignore
      }
    }

    const pc = new RTCPeerConnection({ iceServers });
    const state: PeerState = { pc, pendingIce: [] };
    const videoTrack = currentStream.getVideoTracks()[0];
    if (videoTrack) {
      state.sender = pc.addTrack(videoTrack, currentStream);
      applySenderQuality(state.sender, currentTier);
    }

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || stopped) return;
      const candJson = JSON.stringify(ev.candidate.toJSON());
      if (signalingMode === 'firestore') {
        const uid = auth.currentUser?.uid;
        if (!uid) return;
        const sigId = makeSafeId('ipub');
        fsSentSignalIds.add(sigId);
        setDoc(doc(db, 'booths', boothId, 'signal', sigId), {
          type: 'ice_pub',
          fromUid: uid,
          sessionKey: viewerKey,
          candidate: candJson,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      } else if (clientKey) {
        postSignal({
          boothId,
          role: 'publisher',
          clientKey,
          toKey: viewerKey,
          type: 'ice',
          candidate: candJson,
        });
      }
    };

    const markPeerConnected = () => {
      if (stopped) return;
      onStats({
        status: 'connected',
        rttMs: null,
        fps: null,
        ...getTrackDimensions(),
        viewerCount: Math.max(peers.size, relayCount),
        qualityTier: currentTier,
        cameraOnline: true,
        mode: 'webrtc',
      });
    };

    pc.oniceconnectionstatechange = () => {
      if (stopped) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        markPeerConnected();
      }
    };

    pc.onconnectionstatechange = () => {
      if (stopped) return;
      if (pc.connectionState === 'connected') {
        markPeerConnected();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        closePeer(viewerKey);
        if (peers.size === 0 && !relayNeeded) {
          onStats({
            status: 'waiting',
            rttMs: null,
            fps: null,
            ...getTrackDimensions(),
            viewerCount: 0,
            qualityTier: currentTier,
            cameraOnline: true,
          });
        }
      }
    };

    peers.set(viewerKey, state);
    return state;
  };

  const handleSignalMessage = async (raw: string) => {
    if (stopped) return;
    let data: {
      type?: string;
      fromKey?: string;
      viewerKey?: string;
      viewerCount?: number;
      relayNeeded?: boolean;
      needed?: boolean;
      relayCount?: number;
      sdp?: string;
      candidate?: string;
      pendingGuestJudgments?: GuestJudgmentPrompt[];
      judgment?: GuestJudgmentPrompt;
      pendingAssistAlerts?: AssistAlert[];
      alert?: AssistAlert;
    };
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data.type === 'ready') {
      if (data.relayNeeded) {
        syncRelayLoop(true, data.relayCount);
      }
      if (Array.isArray(data.pendingGuestJudgments) && onGuestJudgmentsSync) {
        onGuestJudgmentsSync(data.pendingGuestJudgments);
      }
      if (Array.isArray(data.pendingAssistAlerts) && onAssistAlertsSync) {
        onAssistAlertsSync(data.pendingAssistAlerts);
      }
      return;
    }

    if (data.type === 'win_judgment_prompt' && data.judgment && onGuestJudgment) {
      onGuestJudgment(data.judgment);
      return;
    }

    if (data.type === 'assist_alert' && data.alert && onAssistAlert) {
      onAssistAlert(data.alert);
      return;
    }

    if (data.type === 'relay_state') {
      syncRelayLoop(Boolean(data.needed), data.relayCount);
      return;
    }

    if (data.type === 'replaced') {
      stopped = true;
      stopRelayLoop();
      closeAllPeers();
      onStats({
        status: 'disconnected',
        rttMs: null,
        fps: null,
        cameraOnline: false,
        error: '別端末または別タブから同じ筐体のカメラ配信が開始されました。',
      });
      return;
    }

    if (data.type === 'viewer_left' && data.viewerKey) {
      closePeer(data.viewerKey);
      onStats({
        status: peers.size > 0 ? 'connected' : 'waiting',
        rttMs: null,
        fps: null,
        ...getTrackDimensions(),
        viewerCount: typeof data.viewerCount === 'number' ? data.viewerCount : peers.size,
        qualityTier: currentTier,
        cameraOnline: true,
      });
      return;
    }

    if (data.type === 'offer' && data.fromKey && typeof data.sdp === 'string') {
      const viewerKey = data.fromKey;
      try {
        const peerState = ensurePeer(viewerKey);
        await peerState.pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: data.sdp }));

        // Flush queued ICE candidates
        while (peerState.pendingIce.length > 0) {
          const ice = peerState.pendingIce.shift();
          if (ice) {
            await peerState.pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
          }
        }

        const answer = await peerState.pc.createAnswer();
        await peerState.pc.setLocalDescription(answer);
        if (clientKey && answer.sdp) {
          await postSignal({
            boothId,
            role: 'publisher',
            clientKey,
            toKey: viewerKey,
            type: 'answer',
            sdp: answer.sdp,
          });
        }
        onStats({
          status: 'connecting',
          rttMs: null,
          fps: null,
          ...getTrackDimensions(),
          viewerCount: peers.size,
          qualityTier: currentTier,
          cameraOnline: true,
        });
      } catch (err) {
        onStats({
          status: 'error',
          rttMs: null,
          fps: null,
          ...getTrackDimensions(),
          viewerCount: peers.size,
          qualityTier: currentTier,
          cameraOnline: true,
          error: err instanceof Error ? err.message : 'WebRTC応答エラー',
        });
      }
      return;
    }

    if (data.type === 'ice' && data.fromKey && typeof data.candidate === 'string') {
      const peerState = peers.get(data.fromKey);
      if (!peerState) return;
      try {
        const ice = JSON.parse(data.candidate) as RTCIceCandidateInit;
        if (peerState.pc.remoteDescription) {
          await peerState.pc.addIceCandidate(new RTCIceCandidate(ice));
        } else {
          peerState.pendingIce.push(ice);
        }
      } catch {
        // ignore malformed candidate
      }
    }
  };

  const connect = async () => {
    if (stopped) return;
    onStats({
      status: reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
      rttMs: null,
      fps: null,
      ...getTrackDimensions(),
      viewerCount: peers.size,
      qualityTier: currentTier,
      cameraOnline: false,
    });

    try {
      const ticketData = await requestSignalingTicket(boothId, 'publisher', stunUrlsText);
      if (stopped) return;
      clientKey = ticketData.clientKey;
      iceServers = ticketData.iceServers;

      const streamUrl = apiUrl(`/api/webrtc/stream?ticket=${encodeURIComponent(ticketData.ticket)}`);
      es = new EventSource(streamUrl);

      es.onopen = () => {
        if (stopped) return;
        reconnectAttempts = 0;
        onStats({
          status: peers.size > 0 ? 'connected' : 'waiting',
          rttMs: null,
          fps: null,
          ...getTrackDimensions(),
          viewerCount: peers.size,
          qualityTier: currentTier,
          cameraOnline: true,
        });
      };

      es.onmessage = (event) => {
        handleSignalMessage(event.data);
      };

      es.onerror = () => {
        if (stopped) return;
        scheduleReconnect('シグナリング接続が切断されました。自動再接続中...');
      };

      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = window.setInterval(async () => {
        if (stopped || !clientKey) return;
        const r = await postSignal({
          boothId,
          role: 'publisher',
          clientKey,
          type: 'heartbeat',
        });
        if (!r.ok && (r.status === 404 || r.status === 409)) {
          scheduleReconnect('配信セッションを再確立しています...');
        }
      }, 5000);
    } catch (err) {
      if (stopped) return;
      if (err instanceof ServerSignalingUnavailableError) {
        startFirestorePublisherMode();
        return;
      }
      const msg = err instanceof Error ? err.message : 'カメラ配信認証エラー';
      if (msg.includes('権限') || msg.includes('管理者のみ')) {
        stopped = true;
        onStats({
          status: 'error',
          rttMs: null,
          fps: null,
          cameraOnline: false,
          error: msg,
        });
        return;
      }
      scheduleReconnect(msg);
    }
  };

  const startFirestorePublisherMode = () => {
    if (stopped) return;
    const uid = auth.currentUser?.uid;
    if (!uid) {
      onStats({
        status: 'error',
        rttMs: null,
        fps: null,
        cameraOnline: false,
        error: 'ログインが必要です。',
      });
      return;
    }
    signalingMode = 'firestore';
    iceServers = parseClientIceServers(stunUrlsText);
    reconnectAttempts = 0;

    if (fsUnsubSignals) {
      fsUnsubSignals();
      fsUnsubSignals = null;
    }

    onStats({
      status: peers.size > 0 ? 'connected' : 'waiting',
      rttMs: null,
      fps: null,
      ...getTrackDimensions(),
      viewerCount: peers.size,
      qualityTier: currentTier,
      cameraOnline: true,
    });

    const sigCol = collection(db, 'booths', boothId, 'signal');
    fsUnsubSignals = onSnapshot(
      query(sigCol, limit(100)),
      (snap) => {
        if (stopped) return;
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const sigId = change.doc.id;
          if (fsProcessedIds.has(sigId)) continue;
          const data = change.doc.data() as {
            type?: string;
            fromUid?: string;
            sessionKey?: string;
            sdp?: string;
            candidate?: string;
          };
          if (data.type !== 'offer' && data.type !== 'ice_view') continue;
          if (!data.sessionKey) continue;

          fsProcessedIds.add(sigId);
          const viewerKey = data.sessionKey;

          if (data.type === 'offer' && typeof data.sdp === 'string') {
            (async () => {
              try {
                const peerState = ensurePeer(viewerKey);
                const buffered = earlyIceBySession.get(viewerKey);
                if (buffered && buffered.length > 0) {
                  peerState.pendingIce.push(...buffered);
                  earlyIceBySession.delete(viewerKey);
                }
                await peerState.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: 'offer', sdp: data.sdp })
                );
                while (peerState.pendingIce.length > 0) {
                  const ice = peerState.pendingIce.shift();
                  if (ice) {
                    await peerState.pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
                  }
                }
                const answer = await peerState.pc.createAnswer();
                await peerState.pc.setLocalDescription(answer);
                if (!stopped && answer.sdp) {
                  const ansId = makeSafeId('ans');
                  fsSentSignalIds.add(ansId);
                  await setDoc(doc(db, 'booths', boothId, 'signal', ansId), {
                    type: 'answer',
                    fromUid: uid,
                    toUid: data.fromUid || null,
                    sessionKey: viewerKey,
                    sdp: answer.sdp,
                    createdAt: serverTimestamp(),
                  });
                }
                onStats({
                  status: 'connecting',
                  rttMs: null,
                  fps: null,
                  ...getTrackDimensions(),
                  viewerCount: peers.size,
                  qualityTier: currentTier,
                  cameraOnline: true,
                });
              } catch (err) {
                onStats({
                  status: 'error',
                  rttMs: null,
                  fps: null,
                  ...getTrackDimensions(),
                  viewerCount: peers.size,
                  qualityTier: currentTier,
                  cameraOnline: true,
                  error: err instanceof Error ? err.message : 'WebRTC応答エラー',
                });
              } finally {
                deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
              }
            })();
          } else if (data.type === 'ice_view' && typeof data.candidate === 'string') {
            try {
              const ice = JSON.parse(data.candidate) as RTCIceCandidateInit;
              const peerState = peers.get(viewerKey);
              if (peerState) {
                if (peerState.pc.remoteDescription) {
                  peerState.pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
                } else {
                  peerState.pendingIce.push(ice);
                }
              } else {
                const arr = earlyIceBySession.get(viewerKey) ?? [];
                if (arr.length < 30) {
                  arr.push(ice);
                  earlyIceBySession.set(viewerKey, arr);
                }
              }
            } catch {
              // ignore malformed ICE
            }
            deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
          }
        }
      },
      (err) => {
        if (stopped) return;
        onStats({
          status: 'error',
          rttMs: null,
          fps: null,
          cameraOnline: false,
          error: `シグナリング待機エラー: ${err.message}`,
        });
      }
    );
  };

  // Real outbound stats & adaptive quality adjustment loop
  const statsTimer = window.setInterval(async () => {
    if (stopped) return;
    let connectedCount = 0;
    let maxRttMs: number | null = null;
    let fps: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let totalBytesSent = 0;
    let totalPacketsLost = 0;
    let totalPacketsSent = 0;

    for (const p of peers.values()) {
      if (p.pc.connectionState !== 'connected') continue;
      connectedCount += 1;
      try {
        const report = await p.pc.getStats();
        report.forEach((stat) => {
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && typeof stat.currentRoundTripTime === 'number') {
            const ms = Math.round(stat.currentRoundTripTime * 1000);
            maxRttMs = maxRttMs === null ? ms : Math.max(maxRttMs, ms);
          }
          if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
            if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);
            if (typeof stat.frameWidth === 'number') width = stat.frameWidth;
            if (typeof stat.frameHeight === 'number') height = stat.frameHeight;
            if (typeof stat.bytesSent === 'number') totalBytesSent += stat.bytesSent;
            if (typeof stat.packetsSent === 'number') totalPacketsSent += stat.packetsSent;
          }
          if (stat.type === 'remote-inbound-rtp' && stat.kind === 'video') {
            if (typeof stat.packetsLost === 'number') totalPacketsLost += stat.packetsLost;
          }
        });
      } catch {
        // ignore stats error
      }
    }

    const now = Date.now();
    let bitrateKbps: number | null = null;
    if (lastStatsAt > 0 && totalBytesSent >= lastBytesSent) {
      const dtSec = (now - lastStatsAt) / 1000;
      if (dtSec > 0.5) {
        bitrateKbps = Math.round(((totalBytesSent - lastBytesSent) * 8) / dtSec / 1000);
      }
    }
    lastBytesSent = totalBytesSent;
    lastStatsAt = now;

    if (connectedCount > 0 && adaptiveQuality) {
      const lossRatio = totalPacketsSent > 0 ? totalPacketsLost / (totalPacketsSent + totalPacketsLost) : 0;
      let targetTier: WebRtcQualityTier = currentTier;
      if ((maxRttMs !== null && maxRttMs >= 260) || lossRatio >= 0.08) {
        targetTier = 'low';
        goodStreak = 0;
      } else if ((maxRttMs !== null && maxRttMs >= 140) || lossRatio >= 0.03) {
        targetTier = 'medium';
        goodStreak = 0;
      } else {
        goodStreak += 1;
        if (goodStreak >= 3) {
          targetTier = 'high';
        }
      }
      if (targetTier !== currentTier) {
        currentTier = targetTier;
        for (const p of peers.values()) {
          await applySenderQuality(p.sender, currentTier);
        }
      }
    }

    const dims = getTrackDimensions();
    if (connectedCount > 0) {
      onStats({
        status: 'connected',
        rttMs: maxRttMs,
        fps,
        width: width ?? dims.width,
        height: height ?? dims.height,
        bitrateKbps,
        viewerCount: Math.max(peers.size, relayCount),
        qualityTier: currentTier,
        cameraOnline: true,
        mode: 'webrtc',
      });
    } else if (relayNeeded && relayTimer !== null) {
      onStats({
        status: 'connected',
        rttMs: null,
        fps: 8,
        width: dims.width,
        height: dims.height,
        bitrateKbps: null,
        viewerCount: Math.max(peers.size, relayCount),
        qualityTier: currentTier,
        cameraOnline: true,
        mode: 'relay',
      });
    } else if ((es && es.readyState === EventSource.OPEN) || (signalingMode === 'firestore' && fsUnsubSignals)) {
      onStats({
        status: 'waiting',
        rttMs: null,
        fps: null,
        width: dims.width,
        height: dims.height,
        bitrateKbps: null,
        viewerCount: 0,
        qualityTier: currentTier,
        cameraOnline: true,
      });
    }
  }, 2000);

  connect();

  return {
    replaceStream: async (nextStream: MediaStream) => {
      currentStream = nextStream;
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;
      for (const p of peers.values()) {
        if (p.sender && typeof p.sender.replaceTrack === 'function') {
          try {
            await p.sender.replaceTrack(newTrack);
            await applySenderQuality(p.sender, currentTier);
          } catch {
            // fallback: viewer will reconnect on renegotiation
          }
        }
      }
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      stopRelayLoop();
      window.clearInterval(statsTimer);
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const keyToStop = clientKey;
      clientKey = null;
      if (fsUnsubSignals) {
        fsUnsubSignals();
        fsUnsubSignals = null;
      }
      if (es) {
        es.close();
        es = null;
      }
      closeAllPeers();
      if (signalingMode === 'firestore') {
        earlyIceBySession.clear();
        for (const sigId of fsSentSignalIds) {
          deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
        }
        fsSentSignalIds.clear();
      } else {
        // Tell server immediately so viewers turn offline & active play sends STOP
        getIdToken()
          .then((token) =>
            fetch(apiUrl('/api/webrtc/stop-publisher'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ boothId, clientKey: keyToStop || undefined }),
            })
          )
          .catch(() => {});
      }
      onStats({
        status: 'disconnected',
        rttMs: null,
        fps: null,
        viewerCount: 0,
        cameraOnline: false,
      });
    },
  };
}

/**
 * Authenticated player/viewer WebRTC consumer using existing server signaling.
 * - Auto-connects and auto-reconnects on disconnect
 * - Honestly reports connecting / offline / reconnecting / connected / error
 * - Measures real RTT (latency), FPS, resolution, and bitrate from getStats()
 */
export function startCameraViewer(params: {
  boothId: string;
  videoEl: HTMLVideoElement;
  relayImgEl?: HTMLImageElement | null;
  stunUrlsText?: string;
  onStats: (stats: WebRtcStats) => void;
}): WebRtcSessionHandle {
  const { boothId, videoEl, relayImgEl, stunUrlsText, onStats } = params;
  let stopped = false;
  let es: EventSource | null = null;
  let pc: RTCPeerConnection | null = null;
  let clientKey: string | null = null;
  let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  let reconnectTimer: number | null = null;
  let relayFallbackTimer: number | null = null;
  let relayWatchdogTimer: number | null = null;
  let peerDisconnectTimer: number | null = null;
  let relayRequested = false;
  let relayActive = false;
  let webrtcConnected = false;
  let reconnectAttempts = 0;
  let pendingIce: RTCIceCandidateInit[] = [];
  let lastBytesReceived = 0;
  let lastStatsAt = 0;
  let cameraOnlineKnown = false;
  let signalingMode: 'server' | 'firestore' = 'server';
  let fsUnsubBooth: (() => void) | null = null;
  let fsUnsubSignals: (() => void) | null = null;
  let fsSessionKey: string | null = null;
  const fsProcessedIds = new Set<string>();
  const fsSentSignalIds = new Set<string>();

  const clearRelayTimers = () => {
    if (relayFallbackTimer !== null) {
      window.clearTimeout(relayFallbackTimer);
      relayFallbackTimer = null;
    }
    if (relayWatchdogTimer !== null) {
      window.clearTimeout(relayWatchdogTimer);
      relayWatchdogTimer = null;
    }
    if (peerDisconnectTimer !== null) {
      window.clearTimeout(peerDisconnectTimer);
      peerDisconnectTimer = null;
    }
  };

  const resetRelayDisplay = () => {
    relayActive = false;
    if (relayWatchdogTimer !== null) {
      window.clearTimeout(relayWatchdogTimer);
      relayWatchdogTimer = null;
    }
    if (relayImgEl) {
      relayImgEl.removeAttribute('src');
    }
  };

  const requestRelayFallback = () => {
    if (stopped || webrtcConnected || !cameraOnlineKnown || signalingMode !== 'server' || !clientKey) {
      return;
    }
    if (relayRequested) return;
    relayRequested = true;
    void postSignal({
      boothId,
      role: 'viewer',
      clientKey,
      type: 'relay_request',
    });
  };

  const releaseRelayFallback = () => {
    if (!relayRequested && !relayActive) return;
    relayRequested = false;
    resetRelayDisplay();
    if (signalingMode === 'server' && clientKey) {
      void postSignal({
        boothId,
        role: 'viewer',
        clientKey,
        type: 'relay_release',
      });
    }
  };

  const closePeer = () => {
    pendingIce = [];
    webrtcConnected = false;
    if (relayFallbackTimer !== null) {
      window.clearTimeout(relayFallbackTimer);
      relayFallbackTimer = null;
    }
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      pc = null;
    }
    if (videoEl.srcObject) {
      videoEl.srcObject = null;
    }
  };

  const createOfferPeer = async () => {
    if (stopped || !clientKey || !cameraOnlineKnown) return;
    closePeer();

    if (!relayActive) {
      onStats({
        status: reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
        rttMs: null,
        fps: null,
        cameraOnline: true,
      });
    }

    // If WebRTC P2P cannot connect within 4.5s (e.g. mobile CGNAT without TURN), switch seamlessly to live server relay
    if (signalingMode === 'server' && !relayActive) {
      if (relayFallbackTimer !== null) window.clearTimeout(relayFallbackTimer);
      relayFallbackTimer = window.setTimeout(() => {
        if (!stopped && !webrtcConnected && cameraOnlineKnown) {
          requestRelayFallback();
        }
      }, 4500);
    }

    const peer = new RTCPeerConnection({ iceServers });
    pc = peer;

    if (typeof peer.addTransceiver === 'function') {
      try {
        peer.addTransceiver('video', { direction: 'recvonly' });
      } catch {
        // older Android browser fallback handled via offerToReceiveVideo
      }
    }

    peer.ontrack = (ev) => {
      if (stopped || pc !== peer) return;
      if (ev.receiver && 'playoutDelayHint' in ev.receiver) {
        try {
          (ev.receiver as { playoutDelayHint?: number }).playoutDelayHint = 0;
        } catch {
          // unsupported property
        }
      }
      const remoteStream =
        ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      if (videoEl.srcObject !== remoteStream) {
        videoEl.srcObject = remoteStream;
      }
      const tryPlay = () => {
        if (!stopped && pc === peer) {
          videoEl.play().catch(() => {});
        }
      };
      tryPlay();
      videoEl.addEventListener('loadedmetadata', tryPlay, { once: true });
      videoEl.addEventListener('canplay', tryPlay, { once: true });
      reconnectAttempts = 0;
      onStats({
        status: 'connected',
        rttMs: null,
        fps: null,
        cameraOnline: true,
        mode: 'webrtc',
      });
    };

    peer.onicecandidate = (ev) => {
      if (!ev.candidate || stopped) return;
      const candJson = JSON.stringify(ev.candidate.toJSON());
      if (signalingMode === 'firestore') {
        const uid = auth.currentUser?.uid;
        if (!uid || !fsSessionKey) return;
        const sigId = makeSafeId('iview');
        fsSentSignalIds.add(sigId);
        setDoc(doc(db, 'booths', boothId, 'signal', sigId), {
          type: 'ice_view',
          fromUid: uid,
          sessionKey: fsSessionKey,
          candidate: candJson,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      } else if (clientKey) {
        postSignal({
          boothId,
          role: 'viewer',
          clientKey,
          type: 'ice',
          candidate: candJson,
        });
      }
    };

    const markViewerWebRtcConnected = () => {
      if (stopped || pc !== peer) return;
      webrtcConnected = true;
      reconnectAttempts = 0;
      if (relayFallbackTimer !== null) {
        window.clearTimeout(relayFallbackTimer);
        relayFallbackTimer = null;
      }
      releaseRelayFallback();
      onStats({
        status: 'connected',
        rttMs: null,
        fps: null,
        cameraOnline: true,
        mode: 'webrtc',
      });
    };

    peer.oniceconnectionstatechange = () => {
      if (stopped || pc !== peer) return;
      if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
        markViewerWebRtcConnected();
      } else if (peer.iceConnectionState === 'failed') {
        if (cameraOnlineKnown && signalingMode === 'server') {
          requestRelayFallback();
        }
      }
    };

    peer.onconnectionstatechange = () => {
      if (stopped || pc !== peer) return;
      if (peerDisconnectTimer !== null) {
        window.clearTimeout(peerDisconnectTimer);
        peerDisconnectTimer = null;
      }
      if (peer.connectionState === 'connected') {
        markViewerWebRtcConnected();
      } else if (peer.connectionState === 'disconnected') {
        // Brief mobile/Wi-Fi ICE blip: proactively ask for relay and allow 3.5s to recover
        if (cameraOnlineKnown && signalingMode === 'server') {
          requestRelayFallback();
        }
        peerDisconnectTimer = window.setTimeout(() => {
          peerDisconnectTimer = null;
          if (stopped || pc !== peer || peer.connectionState === 'connected') return;
          webrtcConnected = false;
          if (cameraOnlineKnown) {
            if (!relayActive) {
              schedulePeerRetry();
            }
          } else {
            releaseRelayFallback();
            closePeer();
            onStats({
              status: 'offline',
              rttMs: null,
              fps: null,
              cameraOnline: false,
            });
          }
        }, 3500);
      } else if (peer.connectionState === 'failed') {
        webrtcConnected = false;
        if (cameraOnlineKnown) {
          if (signalingMode === 'server') {
            requestRelayFallback();
          }
          if (!relayActive) {
            schedulePeerRetry();
          }
        } else {
          releaseRelayFallback();
          closePeer();
          onStats({
            status: 'offline',
            rttMs: null,
            fps: null,
            cameraOnline: false,
          });
        }
      }
    };

    try {
      const offer = await peer.createOffer(
        typeof peer.addTransceiver === 'function' ? undefined : { offerToReceiveVideo: true, offerToReceiveAudio: false }
      );
      await peer.setLocalDescription(offer);
      if (!offer.sdp || stopped) return;
      if (signalingMode === 'firestore') {
        const uid = auth.currentUser?.uid;
        if (!uid || !fsSessionKey) return;
        const offerId = makeSafeId('off');
        fsSentSignalIds.add(offerId);
        await setDoc(doc(db, 'booths', boothId, 'signal', offerId), {
          type: 'offer',
          fromUid: uid,
          sessionKey: fsSessionKey,
          sdp: offer.sdp,
          createdAt: serverTimestamp(),
        });
      } else {
        if (!clientKey) return;
        const sent = await postSignal({
          boothId,
          role: 'viewer',
          clientKey,
          type: 'offer',
          sdp: offer.sdp,
        });
        if (!sent.ok && !stopped) {
          if (sent.status === 503) {
            cameraOnlineKnown = false;
            closePeer();
            onStats({ status: 'offline', rttMs: null, fps: null, cameraOnline: false });
          } else {
            schedulePeerRetry();
          }
        }
      }
    } catch (err) {
      if (!stopped) {
        onStats({
          status: 'error',
          rttMs: null,
          fps: null,
          cameraOnline: cameraOnlineKnown,
          error: err instanceof Error ? err.message : '映像オファー作成エラー',
        });
      }
    }
  };

  const schedulePeerRetry = () => {
    if (stopped) return;
    closePeer();
    reconnectAttempts += 1;
    const delayMs = Math.min(5000, 1200 * reconnectAttempts);
    onStats({
      status: 'reconnecting',
      rttMs: null,
      fps: null,
      cameraOnline: cameraOnlineKnown,
    });
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      if (signalingMode === 'firestore') {
        if (cameraOnlineKnown) {
          startFirestoreViewerSession();
        }
      } else if (cameraOnlineKnown) {
        createOfferPeer();
      } else {
        connectSignaling();
      }
    }, delayMs);
  };

  const scheduleSignalingReconnect = (errText?: string) => {
    if (stopped) return;
    if (es) {
      es.close();
      es = null;
    }
    closePeer();
    reconnectAttempts += 1;
    const delayMs = Math.min(5000, 1500 * reconnectAttempts);
    onStats({
      status: 'reconnecting',
      rttMs: null,
      fps: null,
      cameraOnline: false,
      error: errText,
    });
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      connectSignaling();
    }, delayMs);
  };

  const connectSignaling = async () => {
    if (stopped) return;
    onStats({
      status: reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
      rttMs: null,
      fps: null,
      cameraOnline: false,
    });

    try {
      const ticketData = await requestSignalingTicket(boothId, 'viewer', stunUrlsText);
      if (stopped) return;
      clientKey = ticketData.clientKey;
      iceServers = ticketData.iceServers;

      es = new EventSource(apiUrl(`/api/webrtc/stream?ticket=${encodeURIComponent(ticketData.ticket)}`));

      es.onmessage = async (event) => {
        if (stopped) return;
        let data: {
          type?: string;
          cameraOnline?: boolean;
          sdp?: string;
          candidate?: string;
          data?: string;
          ts?: number;
        };
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        if (data.type === 'relay_frame' && typeof data.data === 'string' && !webrtcConnected) {
          cameraOnlineKnown = true;
          relayActive = true;
          reconnectAttempts = 0;
          if (relayImgEl) {
            relayImgEl.src = `data:image/jpeg;base64,${data.data}`;
          }
          if (relayWatchdogTimer !== null) window.clearTimeout(relayWatchdogTimer);
          relayWatchdogTimer = window.setTimeout(() => {
            if (!stopped && !webrtcConnected) {
              resetRelayDisplay();
              onStats({
                status: cameraOnlineKnown ? 'reconnecting' : 'offline',
                rttMs: null,
                fps: null,
                cameraOnline: cameraOnlineKnown,
              });
            }
          }, 7000);
          onStats({
            status: 'connected',
            rttMs: null,
            fps: 8,
            cameraOnline: true,
            mode: 'relay',
          });
          return;
        }

        if (data.type === 'ready' || data.type === 'camera_status') {
          const nextOnline = Boolean(data.cameraOnline);
          const wasOnline = cameraOnlineKnown;
          cameraOnlineKnown = nextOnline;
          if (!nextOnline) {
            relayRequested = false;
            clearRelayTimers();
            resetRelayDisplay();
            closePeer();
            onStats({
              status: 'offline',
              rttMs: null,
              fps: null,
              cameraOnline: false,
            });
          } else if (!wasOnline || (!relayActive && (!pc || pc.connectionState === 'failed' || pc.connectionState === 'closed'))) {
            relayRequested = false;
            createOfferPeer();
          }
          return;
        }

        if (data.type === 'answer' && typeof data.sdp === 'string' && pc && !pc.remoteDescription) {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: data.sdp }));
            while (pendingIce.length > 0) {
              const ice = pendingIce.shift();
              if (ice && pc) {
                await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
              }
            }
          } catch (err) {
            onStats({
              status: 'error',
              rttMs: null,
              fps: null,
              cameraOnline: cameraOnlineKnown,
              error: err instanceof Error ? err.message : 'SDP応答エラー',
            });
          }
          return;
        }

        if (data.type === 'ice' && typeof data.candidate === 'string' && pc) {
          try {
            const ice = JSON.parse(data.candidate) as RTCIceCandidateInit;
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(ice));
            } else {
              pendingIce.push(ice);
            }
          } catch {
            // ignore malformed ICE
          }
        }
      };

      es.onerror = () => {
        if (stopped) return;
        scheduleSignalingReconnect('映像シグナリングが切断されました。再接続中...');
      };
    } catch (err) {
      if (stopped) return;
      if (err instanceof ServerSignalingUnavailableError) {
        startFirestoreViewerMode();
        return;
      }
      if (err instanceof BoothFullError || (err instanceof Error && err.message.includes('満員'))) {
        stopped = true;
        onStats({
          status: 'error',
          rttMs: null,
          fps: null,
          cameraOnline: false,
          error: err instanceof Error ? err.message : 'このブースは満員です（同時閲覧上限15人）。しばらくお待ちください。',
        });
        return;
      }
      scheduleSignalingReconnect(err instanceof Error ? err.message : '映像接続認証エラー');
    }
  };

  const cleanupFirestoreViewerSignals = () => {
    if (fsUnsubSignals) {
      fsUnsubSignals();
      fsUnsubSignals = null;
    }
    for (const sigId of fsSentSignalIds) {
      deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
    }
    fsSentSignalIds.clear();
  };

  const startFirestoreViewerSession = () => {
    if (stopped || !cameraOnlineKnown) return;
    cleanupFirestoreViewerSignals();
    const sKey = makeSafeId('v');
    fsSessionKey = sKey;
    clientKey = sKey;

    const sigCol = collection(db, 'booths', boothId, 'signal');
    fsUnsubSignals = onSnapshot(
      query(sigCol, where('sessionKey', '==', sKey), limit(40)),
      async (snap) => {
        if (stopped || fsSessionKey !== sKey) return;
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const sigId = change.doc.id;
          if (fsProcessedIds.has(sigId)) continue;
          const data = change.doc.data() as {
            type?: string;
            sdp?: string;
            candidate?: string;
          };
          if (data.type !== 'answer' && data.type !== 'ice_pub') continue;
          fsProcessedIds.add(sigId);

          if (data.type === 'answer' && typeof data.sdp === 'string' && pc && !pc.remoteDescription) {
            try {
              await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: data.sdp }));
              while (pendingIce.length > 0) {
                const ice = pendingIce.shift();
                if (ice && pc) {
                  await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
                }
              }
            } catch (err) {
              onStats({
                status: 'error',
                rttMs: null,
                fps: null,
                cameraOnline: cameraOnlineKnown,
                error: err instanceof Error ? err.message : 'SDP応答エラー',
              });
            } finally {
              deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
            }
          } else if (data.type === 'ice_pub' && typeof data.candidate === 'string' && pc) {
            try {
              const ice = JSON.parse(data.candidate) as RTCIceCandidateInit;
              if (pc.remoteDescription) {
                await pc.addIceCandidate(new RTCIceCandidate(ice));
              } else {
                pendingIce.push(ice);
              }
            } catch {
              // ignore malformed ICE
            } finally {
              deleteDoc(doc(db, 'booths', boothId, 'signal', sigId)).catch(() => {});
            }
          }
        }
      }
    );

    createOfferPeer();
  };

  const startFirestoreViewerMode = () => {
    if (stopped) return;
    signalingMode = 'firestore';
    iceServers = parseClientIceServers(stunUrlsText);

    if (fsUnsubBooth) {
      fsUnsubBooth();
      fsUnsubBooth = null;
    }

    fsUnsubBooth = onSnapshot(
      doc(db, 'booths', boothId),
      (snap) => {
        if (stopped) return;
        const d = snap.data() as { cameraOnline?: boolean; cameraLastSeenAt?: number | null } | undefined;
        const nextOnline = Boolean(
          d?.cameraOnline === true &&
            typeof d.cameraLastSeenAt === 'number' &&
            Math.abs(Date.now() - d.cameraLastSeenAt) < 120000
        );
        const wasOnline = cameraOnlineKnown;
        cameraOnlineKnown = nextOnline;
        if (!nextOnline) {
          cleanupFirestoreViewerSignals();
          closePeer();
          onStats({
            status: 'offline',
            rttMs: null,
            fps: null,
            cameraOnline: false,
          });
        } else if (!wasOnline || !pc || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          startFirestoreViewerSession();
        }
      },
      () => {
        if (!stopped) {
          onStats({ status: 'offline', rttMs: null, fps: null, cameraOnline: false });
        }
      }
    );
  };

  // Honest real-time stats loop
  const statsTimer = window.setInterval(async () => {
    if (stopped || !pc || pc.connectionState !== 'connected') return;
    try {
      const report = await pc.getStats();
      let rttMs: number | null = null;
      let fps: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      let bytesReceived = 0;

      report.forEach((stat) => {
        if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && typeof stat.currentRoundTripTime === 'number') {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
        if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
          if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);
          if (typeof stat.frameWidth === 'number') width = stat.frameWidth;
          if (typeof stat.frameHeight === 'number') height = stat.frameHeight;
          if (typeof stat.bytesReceived === 'number') bytesReceived += stat.bytesReceived;
        }
      });

      const now = Date.now();
      let bitrateKbps: number | null = null;
      if (lastStatsAt > 0 && bytesReceived >= lastBytesReceived) {
        const dtSec = (now - lastStatsAt) / 1000;
        if (dtSec > 0.5) {
          bitrateKbps = Math.round(((bytesReceived - lastBytesReceived) * 8) / dtSec / 1000);
        }
      }
      lastBytesReceived = bytesReceived;
      lastStatsAt = now;

      onStats({
        status: 'connected',
        rttMs,
        fps,
        width: width ?? (videoEl.videoWidth || null),
        height: height ?? (videoEl.videoHeight || null),
        bitrateKbps,
        cameraOnline: true,
      });
    } catch {
      // ignore stats read error
    }
  }, 1500);

  connectSignaling();

  return {
    stop: () => {
      stopped = true;
      clearRelayTimers();
      releaseRelayFallback();
      window.clearInterval(statsTimer);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (fsUnsubBooth) {
        fsUnsubBooth();
        fsUnsubBooth = null;
      }
      cleanupFirestoreViewerSignals();
      if (es) {
        es.close();
        es = null;
      }
      closePeer();
    },
  };
}
