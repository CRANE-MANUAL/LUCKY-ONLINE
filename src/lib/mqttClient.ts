import { apiUrl } from './api';
import { auth } from './firebase';
import { loadGuestState } from './guestStore';

export type ServerBrokerState =
  | 'unconfigured'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export type Esp32PlaintextStatus =
  | 'ONLINE'
  | 'OFFLINE'
  | 'DROP_SENT_SIMULATION'
  | 'UNKNOWN';

export type PlaintextCraneCommand =
  | 'START'
  | 'RIGHT_ON'
  | 'RIGHT_OFF'
  | 'BACK_ON'
  | 'BACK_OFF'
  | 'STOP';

export type AdminManualCommand =
  | 'START'
  | 'RIGHT_ON'
  | 'RIGHT_OFF'
  | 'BACK_ON'
  | 'BACK_OFF'
  | 'DROP'
  | 'STOP'
  | 'HEARTBEAT';

export type ServerSessionStage =
  | 'idle'
  | 'started'
  | 'right_moving'
  | 'right_done'
  | 'back_moving'
  | 'awaiting_drop'
  | 'drop_received';

export interface ServerMqttStatus {
  brokerState: ServerBrokerState;
  brokerError: string | null;
  credentialsConfigured: boolean;
  esp32Status: Esp32PlaintextStatus;
  lastStatusText: string | null;
  lastStatusAt: number | null;
  lastCommandSent: string | null;
  lastCommandAt: number | null;
  controlTopic: string;
  statusTopic: string;
  simulationMode: boolean;
  latencyText: string;
  sessionActive: boolean;
  activeBoothId: string | null;
  activeStage: ServerSessionStage;
  activeDropEndsAt?: number | null;
  adminManualActive?: boolean;
  adminManualMoving?: 'RIGHT' | 'BACK' | null;
  adminManualHeartbeatActive?: boolean;
  updatedAt: number;
}

export const INITIAL_SERVER_MQTT_STATUS: ServerMqttStatus = {
  brokerState: 'disconnected',
  brokerError: null,
  credentialsConfigured: false,
  esp32Status: 'OFFLINE',
  lastStatusText: null,
  lastStatusAt: null,
  lastCommandSent: null,
  lastCommandAt: null,
  controlTopic: 'crane/001/control',
  statusTopic: 'crane/001/status',
  simulationMode: true,
  latencyText: '測定不可',
  sessionActive: false,
  activeBoothId: null,
  activeStage: 'idle',
  activeDropEndsAt: null,
  adminManualActive: false,
  adminManualMoving: null,
  adminManualHeartbeatActive: false,
  updatedAt: 0,
};

/**
 * Browser client for the server-side MQTT proxy (/api/mqtt/*).
 * - Zero MQTT credentials are ever exposed to or stored in the browser.
 * - Uses Firebase ID tokens (Bearer) so the server verifies user & play permission.
 * - All crane commands are plaintext (START, RIGHT_ON, RIGHT_OFF, BACK_ON, BACK_OFF, STOP).
 * - No fake latency numbers (ESP32 lacks PING/ACK -> honestly displays "測定不可").
 */
export class ServerMqttBridge {
  private es: EventSource | null = null;
  private keepaliveTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private pollTimer: number | null = null;
  private closed = false;
  private backendUnavailable = false;
  private onStatus: (status: ServerMqttStatus) => void;

  constructor(onStatus: (status: ServerMqttStatus) => void) {
    this.onStatus = onStatus;
  }

  public startStream(): void {
    this.closed = false;
    this.backendUnavailable = false;
    void this.pollStatusOnce();
    this.openEventSource();
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private startPolling(intervalMs = 2500): void {
    if (this.closed || this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      void this.pollStatusOnce();
    }, intervalMs);
  }

  private async pollStatusOnce(): Promise<boolean> {
    if (this.closed) return false;
    try {
      const res = await fetch(apiUrl('/api/mqtt/status'), { cache: 'no-store' });
      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 || res.status === 405 || (res.ok && !contentType.includes('application/json'))) {
        this.backendUnavailable = true;
        this.onStatus({
          ...INITIAL_SERVER_MQTT_STATUS,
          brokerState: 'error',
          brokerError: 'この公開先ではMQTT中継サーバーが稼働していないため接続できません。',
          esp32Status: 'OFFLINE',
        });
        return false;
      }
      if (!res.ok || !contentType.includes('application/json')) {
        return false;
      }
      const data = (await res.json()) as ServerMqttStatus;
      this.backendUnavailable = false;
      this.onStatus(data);
      return true;
    } catch {
      return false;
    }
  }

  private openEventSource(): void {
    if (this.closed || this.backendUnavailable) return;
    if (this.es) {
      this.es.close();
      this.es = null;
    }

    const es = new EventSource(apiUrl('/api/mqtt/stream'));
    this.es = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as ServerMqttStatus;
        this.backendUnavailable = false;
        this.stopPolling();
        this.onStatus(data);
      } catch {
        // ignore malformed SSE event
      }
    };

    es.onerror = () => {
      es.close();
      this.es = null;
      if (this.closed) return;
      void this.pollStatusOnce().then((ok) => {
        if (this.closed) return;
        if (ok) {
          // Server is reachable via JSON polling even if SSE is blocked by a proxy
          this.startPolling(2500);
          if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => this.openEventSource(), 10000);
        } else if (this.backendUnavailable) {
          this.stopPolling();
          if (this.reconnectTimer !== null) {
            window.clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
          }
        } else {
          this.onStatus({
            ...INITIAL_SERVER_MQTT_STATUS,
            brokerState: 'disconnected',
            brokerError: 'サーバーとの状態ストリームが切断されました。自動再接続中...',
            esp32Status: 'OFFLINE',
          });
          if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => this.openEventSource(), 3000);
        }
      });
    };
  }

  private async getIdToken(): Promise<string | null> {
    const user = auth.currentUser;
    if (!user) return null;
    return user.getIdToken();
  }

  private async getAuthHeaders(): Promise<Record<string, string>> {
    const token = await this.getIdToken();
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
    return { 'X-Guest-Id': loadGuestState().uid };
  }

  public async sendCommand(
    boothId: string,
    cmd: PlaintextCraneCommand,
    sessionId?: string,
    proof?: { historyId?: string; txId?: string; prizeId?: string; tabId?: string; usedItemId?: string }
  ): Promise<{ ok: boolean; error?: string; status?: ServerMqttStatus }> {
    const authHeaders = await this.getAuthHeaders();
    try {
      const res = await fetch(apiUrl('/api/mqtt/command'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          boothId,
          cmd,
          sessionId,
          ...(proof?.tabId ? { tabId: proof.tabId } : {}),
          ...(proof?.historyId ? { historyId: proof.historyId } : {}),
          ...(proof?.txId ? { txId: proof.txId } : {}),
          ...(proof?.prizeId ? { prizeId: proof.prizeId } : {}),
          ...(proof?.usedItemId ? { usedItemId: proof.usedItemId } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: ServerMqttStatus;
      };
      if (!res.ok) {
        return { ok: false, error: json.error || `コマンド送信エラー (${res.status})` };
      }
      if (json.status) {
        this.onStatus(json.status);
      }
      return { ok: Boolean(json.ok), status: json.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '通信エラーが発生しました。',
      };
    }
  }

  public async sendStop(boothId: string, sessionId?: string, tabId?: string): Promise<boolean> {
    this.stopKeepalive();
    const res = await this.sendCommand(boothId, 'STOP', sessionId, { tabId });
    return res.ok;
  }

  public async sendAdminControl(
    cmd: AdminManualCommand,
    options?: { keepHeartbeat?: boolean }
  ): Promise<{ ok: boolean; error?: string; sentPayload?: string; status?: ServerMqttStatus }> {
    const token = await this.getIdToken();
    if (!token) return { ok: false, error: '管理者ログインが必要です。' };
    try {
      const res = await fetch(apiUrl('/api/admin/mqtt/control'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          cmd,
          ...(typeof options?.keepHeartbeat === 'boolean'
            ? { keepHeartbeat: options.keepHeartbeat }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sentPayload?: string;
        status?: ServerMqttStatus;
      };
      if (!res.ok) {
        return { ok: false, error: json.error || `操作送信エラー (${res.status})` };
      }
      if (json.status) {
        this.onStatus(json.status);
      }
      return { ok: Boolean(json.ok), sentPayload: json.sentPayload, status: json.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '通信エラーが発生しました。',
      };
    }
  }

  public async triggerReconnect(): Promise<{ ok: boolean; error?: string }> {
    const token = await this.getIdToken();
    if (!token) return { ok: false, error: 'ログインが必要です。' };
    try {
      const res = await fetch(apiUrl('/api/mqtt/reconnect'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: json.error || '再接続に失敗しました。' };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '再接続エラー' };
    }
  }

  public startKeepalive(onFail: () => void, tabId?: string): void {
    this.stopKeepalive();
    this.keepaliveTimer = window.setInterval(async () => {
      const authHeaders = await this.getAuthHeaders();
      try {
        const res = await fetch(apiUrl('/api/mqtt/keepalive'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({ tabId: tabId || '' }),
        });
        if (!res.ok) {
          this.stopKeepalive();
          onFail();
        }
      } catch {
        this.stopKeepalive();
        onFail();
      }
    }, 120);
  }

  public stopKeepalive(): void {
    if (this.keepaliveTimer !== null) {
      window.clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  public dispose(): void {
    this.closed = true;
    this.stopKeepalive();
    this.stopPolling();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.es) {
      this.es.close();
      this.es = null;
    }
  }
}
