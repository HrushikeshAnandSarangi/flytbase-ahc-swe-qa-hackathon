import { io, type Socket } from 'socket.io-client';
import type {
  IncidentCommand,
  IncidentCommandAck,
  IncidentEvent,
  IncidentSocketSnapshot,
  IncidentTelemetryEnvelope,
} from '@cockpit/protocol';

export type IncidentSocketStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

const SERVER_KICK_RETRY_MS = 1000;
const REJECTED_RETRY_MS = 2000;
const HEARTBEAT_MS = 5000;

export interface IncidentSocketCallbacks {
  onStatus: (status: IncidentSocketStatus) => void;
  onSnapshot: (snap: IncidentSocketSnapshot) => void;
  onEvent: (ev: IncidentEvent) => void;
  onTelemetry: (env: IncidentTelemetryEnvelope) => void;
  onEnded: (data: { endedAt: number }) => void;
  onPong: (data: { serverNow: number; rttMs: number }) => void;
  onFlags?: (flags: Record<string, boolean>) => void;
  onAuthRejected?: (reason: string) => void;
  getLastSeq: () => number;
}

export class IncidentSocketClient {
  status: IncidentSocketStatus = 'disconnected';
  private socket: Socket | null = null;
  private hbTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private ended = false;

  connect(baseUrl: string, auth: { joinToken: string; participantKey: string }, cb: IncidentSocketCallbacks): void {
    this.disconnect();
    this.ended = false;
    this.setStatus('connecting', cb);

    const socket = io(`${baseUrl}/incident`, {
      auth,
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.setStatus('connected', cb);
      const lastSeq = cb.getLastSeq();
      if (lastSeq > 0) {
        socket.emit('resume', { lastSeq });
      }
      this.startHeartbeat(socket);
    });

    socket.on('snapshot', (snap: IncidentSocketSnapshot) => cb.onSnapshot(snap));
    socket.on('event', (ev: IncidentEvent) => cb.onEvent(ev));
    socket.on('telemetry', (env: IncidentTelemetryEnvelope) => cb.onTelemetry(env));
    socket.on('flags', (data: { flags?: Record<string, boolean> }) => {
      if (data?.flags) cb.onFlags?.(data.flags);
    });
    socket.on('ended', (data: { endedAt: number }) => {
      this.ended = true;
      cb.onEnded(data);
    });
    socket.on('pong', (data: { serverNow: number; t?: number }) => {
      const rttMs = typeof data.t === 'number' ? Math.max(0, Date.now() - data.t) : 50;
      cb.onPong({ serverNow: data.serverNow, rttMs });
    });

    socket.on('connect_error', (err: Error) => {
      if (err.message === 'ended' || err.message === 'unauthorized') {
        this.ended = true;
        this.setStatus('disconnected', cb);
        cb.onAuthRejected?.(err.message);
        return;
      }
      this.setStatus('reconnecting', cb);
      if (!socket.active && !this.ended) {
        this.scheduleReconnect(socket, REJECTED_RETRY_MS);
      }
    });

    socket.on('disconnect', (reason: string) => {
      this.stopHeartbeat();
      if (reason === 'io client disconnect' || this.ended) {
        this.setStatus('disconnected', cb);
        return;
      }
      this.setStatus('reconnecting', cb);
      // socket.io-client does not auto-reconnect after io server disconnect (e.g., socket-kick)
      if (reason === 'io server disconnect') {
        this.scheduleReconnect(socket, SERVER_KICK_RETRY_MS);
      }
    });

    socket.io.on('reconnect_failed', () => this.setStatus('disconnected', cb));
  }

  private scheduleReconnect(socket: Socket, delayMs: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.socket === socket && !socket.connected && !this.ended) {
        socket.connect();
      }
    }, delayMs);
  }

  private startHeartbeat(socket: Socket): void {
    this.stopHeartbeat();
    socket.emit('hb', { t: Date.now() });
    this.hbTimer = setInterval(() => {
      if (socket.connected) socket.emit('hb', { t: Date.now() });
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.hbTimer) {
      clearInterval(this.hbTimer);
      this.hbTimer = null;
    }
  }

  simulateOfflineDrop(): void {
    // Used by dev drawer to test network loss without leaving
    if (this.socket) {
      this.socket.disconnect();
    }
  }

  reconnectManual(): void {
    if (this.socket && !this.socket.connected && !this.ended) {
      this.socket.connect();
    }
  }

  setQuality(level: 'full' | 'lite'): void {
    if (this.socket?.connected) {
      this.socket.emit('quality', { level });
    }
  }

  sendCmd(cmd: IncidentCommand, timeoutMs = 6000): Promise<IncidentCommandAck> {
    return new Promise((resolve) => {
      if (!this.socket || !this.socket.connected) {
        resolve({ ok: false, error: 'offline' });
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: 'timeout' });
      }, timeoutMs);
      this.socket.emit('cmd', cmd, (ack: IncidentCommandAck) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ack);
      });
    });
  }

  disconnect(): void {
    this.stopHeartbeat();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.status = 'disconnected';
  }

  private setStatus(s: IncidentSocketStatus, cb: IncidentSocketCallbacks): void {
    if (this.status === s) return;
    this.status = s;
    cb.onStatus(s);
  }
}
