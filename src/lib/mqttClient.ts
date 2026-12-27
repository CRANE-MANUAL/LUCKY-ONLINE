import { auth } from './firebase';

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
  private closed = false;
  private onStatus: (status: ServerMqttStatus) => void;

  constructor(onStatus: (status: ServerMqttStatus) => void) {
    this.onStatus = onStatus;
  }

  public startStream(): void {
    this.closed = false;
    this.openEventSource();
  }

  private openEventSource(): void {
    if (this.closed) return;
    if (this.es) {
      this.es.close();
      this.es = null;
    }

    const es = new EventSource('/api/mqtt/stream');
    this.es = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as ServerMqttStatus;
        this.onStatus(data);
      } catch {
        // ignore malformed SSE event
      }
    };

    es.onerror = () => {
      es.close();
      this.es = null;
      this.onStatus({
        ...INITIAL_SERVER_MQTT_STATUS,
        brokerState: 'disconnected',
        brokerError: 'サーバーとの状態ストリームが切断されました。自動再接続中...',
        esp32Status: 'OFFLINE',
      });
      if (!this.closed) {
        if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.openEventSource(), 2500);
      }
    };
  }

  private async getIdToken(): Promise<string | null> {
    const user = auth.currentUser;
    if (!user) return null;
    return user.getIdToken();
  }

  public async sendCommand(
    boothId: string,
    cmd: PlaintextCraneCommand,
    sessionId?: string,
    proof?: { historyId?: string; txId?: string; tabId?: string }
  ): Promise<{ ok: boolean; error?: string; status?: ServerMqttStatus }> {
    const token = await this.getIdToken();
    if (!token) {
      return { ok: false, error: 'ログインが必要です。' };
    }
    try {
      const res = await fetch('/api/mqtt/command', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          boothId,
          cmd,
          sessionId,
          ...(proof?.tabId ? { tabId: proof.tabId } : {}),
          ...(proof?.historyId ? { historyId: proof.historyId } : {}),
          ...(proof?.txId ? { txId: proof.txId } : {}),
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

  public async triggerReconnect(): Promise<{ ok: boolean; error?: string }> {
    const token = await this.getIdToken();
    if (!token) return { ok: false, error: 'ログインが必要です。' };
    try {
      const res = await fetch('/api/mqtt/reconnect', {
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
      const token = await this.getIdToken();
      if (!token) {
        this.stopKeepalive();
        onFail();
        return;
      }
      try {
        const res = await fetch('/api/mqtt/keepalive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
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
