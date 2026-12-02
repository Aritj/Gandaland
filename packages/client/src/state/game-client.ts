import { batch, signal } from '@preact/signals';
import type { Application } from 'pixi.js';
import {
  PROTOCOL_VERSION,
  type ChatMessage,
  type ClientMessage,
  type LobbyInfo,
  type LobbySummary,
  type MatchResult,
  type PlayerId,
  type ServerMessageOf,
} from '@gandaland/engine';
import { OnlineGame } from '../game/online-game.js';
import { CLIENT_MODES } from '../modes.js';
import { ServerConnection } from '../net/connection.js';

const NAME_KEY = 'gandaland.name';
const ACCESS_KEY = 'gandaland.access';
/** Per tab (sessionStorage), so a reload picks the same player back up but other tabs don't. */
const RESUME_KEY = 'gandaland.resume';
const CHAT_KEEP = 100;
/** Waits between reconnect attempts (~40 s in all, a bit longer than the server holds a seat). */
const RETRY_DELAYS_MS = [300, 1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000, 5000, 5000];
/** Server close codes after which reconnecting can't help (see the server's CloseCode). */
const FINAL_CLOSE_CODES = new Set([4000, 4003, 4004, 4008, 4009]);
const REPLACED_CLOSE_CODE = 4009;

export type ConnectionStatus =
  'idle' | 'connecting' | 'reconnecting' | 'connected' | 'disconnected';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

function lobbyIdFromUrl(): string | null {
  const m = /^\/lobby\/([A-Za-z0-9_-]{1,32})\/?$/.exec(location.pathname);
  return m?.[1] ?? null;
}

/**
 * Owns the server connection and all app state (as signals the UI renders from), and starts
 * or stops the in-match view.
 */
export class GameClient {
  readonly status = signal<ConnectionStatus>('idle');
  readonly statusText = signal('');
  readonly name = signal(localStorage.getItem(NAME_KEY) ?? '');
  readonly playerId = signal<PlayerId | null>(null);
  readonly lobbies = signal<LobbySummary[]>([]);
  readonly lobby = signal<LobbyInfo | null>(null);
  readonly chat = signal<ChatMessage[]>([]);
  readonly inMatch = signal(false);
  readonly lastResult = signal<MatchResult | null>(null);
  /** When the lobby's running ready check ends (`performance.now()` ms), or null. */
  readonly readyCheckEndsAt = signal<number | null>(null);
  /** Set when a lobby join needs a password. */
  readonly passwordPrompt = signal<{ lobbyId: string; wrong: boolean } | null>(null);
  readonly toasts = signal<Toast[]>([]);
  /** The Controls dialog is open (key rebinding, quick cast). */
  readonly controlsOpen = signal(false);

  private conn: ServerConnection | null = null;
  private game: OnlineGame | null = null;
  private pendingJoin: string | null = lobbyIdFromUrl();
  /** The lobby we last tried to join, so a password prompt knows which one it is for. */
  private joinTarget: string | null = null;
  private toastId = 0;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly app: Application,
    private readonly gameHost: HTMLElement,
  ) {
    this.setCanvasVisible(false);
  }

  /** Start: connect right away if we already know the player's name. */
  boot(): void {
    if (this.name.value) void this.connect(this.name.value);
  }

  /**
   * Connect and say hello. With a resume token from earlier in this tab, the server picks our
   * player back up (same lobby, same match) if it's still holding it.
   */
  async connect(name: string, opts: { reconnecting?: boolean } = {}): Promise<void> {
    const trimmed = name.trim().slice(0, 20);
    if (!trimmed) return;
    localStorage.setItem(NAME_KEY, trimmed);
    this.name.value = trimmed;
    this.cancelRetry();
    if (!opts.reconnecting) this.retries = 0;
    const old = this.conn;
    this.conn = null;
    old?.close();
    this.status.value = opts.reconnecting ? 'reconnecting' : 'connecting';
    if (!opts.reconnecting) this.statusText.value = 'Connecting…';
    let conn: ServerConnection;
    try {
      conn = await ServerConnection.connect();
    } catch {
      if (opts.reconnecting) return this.scheduleReconnect();
      this.status.value = 'disconnected';
      this.statusText.value = 'Could not reach the server.';
      return;
    }
    this.conn = conn;
    this.wire(conn);
    const accessPassword = sessionStorage.getItem(ACCESS_KEY);
    const resume = sessionStorage.getItem(RESUME_KEY);
    conn.send({
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      name: trimmed,
      ...(accessPassword ? { accessPassword } : {}),
      ...(resume ? { resume } : {}),
    });
  }

  changeName(): void {
    if (this.lobby.value) this.send({ type: 'lobby.leave' });
    this.cancelRetry();
    const old = this.conn;
    this.conn = null;
    old?.close();
    localStorage.removeItem(NAME_KEY);
    sessionStorage.removeItem(RESUME_KEY); // a new name is a new player
    batch(() => {
      this.name.value = '';
      this.status.value = 'idle';
      this.lobby.value = null;
    });
  }

  /** Try again after a dropped connection, backing off; give up after ~40 s. */
  private scheduleReconnect(): void {
    const delay = RETRY_DELAYS_MS[this.retries++];
    if (delay === undefined) {
      batch(() => {
        this.status.value = 'disconnected';
        this.statusText.value = 'Lost the connection to the server.';
        this.lobby.value = null;
      });
      return;
    }
    batch(() => {
      this.status.value = 'reconnecting';
      this.statusText.value = 'Connection lost. Reconnecting…';
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect(this.name.value, { reconnecting: true });
    }, delay);
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  send(msg: ClientMessage): void {
    this.conn?.send(msg);
  }

  joinLobby(lobbyId: string, password?: string): void {
    this.joinTarget = lobbyId;
    this.passwordPrompt.value = null;
    this.send({ type: 'lobby.join', lobbyId, ...(password ? { password } : {}) });
  }

  toast(text: string, kind: Toast['kind'] = 'info'): void {
    const t = { id: ++this.toastId, text, kind };
    this.toasts.value = [...this.toasts.value, t];
    setTimeout(() => (this.toasts.value = this.toasts.value.filter((x) => x !== t)), 4500);
  }

  isHost(): boolean {
    return this.lobby.value?.hostId === this.playerId.value;
  }

  // ---- server messages -----------------------------------------------------------------------

  private wire(conn: ServerConnection): void {
    conn.on('welcome', (m) => {
      sessionStorage.setItem(RESUME_KEY, m.resumeToken);
      this.retries = 0;
      const wasInLobby = this.lobby.value?.id ?? null;
      batch(() => {
        this.playerId.value = m.playerId;
        this.status.value = 'connected';
        this.statusText.value = '';
        // Resumed: the server resends the lobby, its chat history and the match.
        if (m.resumed) this.chat.value = [];
        // Not resumed (the server forgot us): start over, rejoining the lobby if we can.
        else this.lobby.value = null;
      });
      if (m.resumed) {
        if (wasInLobby) this.toast('Reconnected');
        this.pendingJoin = null;
        return;
      }
      const target = this.pendingJoin ?? wasInLobby;
      this.pendingJoin = null;
      if (target) this.joinLobby(target);
    });
    conn.on('lobby.list', (m) => (this.lobbies.value = m.lobbies));
    conn.on('lobby.state', (m) => {
      const first = this.lobby.value?.id !== m.lobby.id;
      const check = m.lobby.readyCheck;
      batch(() => {
        this.lobby.value = m.lobby;
        this.readyCheckEndsAt.value =
          check && check.msLeft > 0 ? performance.now() + check.msLeft : null;
      });
      if (first) {
        // Chat was cleared when we left the previous lobby; history for this one arrives
        // before this first state message, so don't clear it here.
        this.lastResult.value = null;
        history.replaceState(null, '', `/lobby/${m.lobby.id}`);
      }
    });
    conn.on('lobby.left', (m) => {
      this.stopGame();
      batch(() => {
        this.lobby.value = null;
        this.chat.value = [];
      });
      history.replaceState(null, '', '/');
      if (m.reason === 'kicked') this.toast('You were kicked from the lobby', 'error');
    });
    conn.on('chat.message', (m) => {
      const { type: _type, ...msg } = m;
      this.chat.value = [...this.chat.value, msg].slice(-CHAT_KEEP);
    });
    conn.on('match.start', (m) => this.startGame(conn, m));
    conn.on('match.end', (m) => {
      this.stopGame();
      this.lastResult.value = m.result;
    });
    conn.on('error', (m) => this.onError(m));
    conn.onClose = (ev) => {
      if (this.conn !== conn) return; // closed on purpose, or replaced by a newer connection
      this.conn = null;
      this.stopGame();
      if (!FINAL_CLOSE_CODES.has(ev.code) && this.name.value) {
        // A blip (wifi, server restart, sleep): keep our place and try to pick it back up.
        this.scheduleReconnect();
        return;
      }
      batch(() => {
        this.status.value = 'disconnected';
        if (ev.code === REPLACED_CLOSE_CODE) {
          this.statusText.value = 'This game continued in another tab or window.';
        } else if (!this.statusText.value) {
          this.statusText.value = 'Disconnected from the server.';
        }
        this.lobby.value = null;
      });
    };
  }

  private onError(m: ServerMessageOf<'error'>): void {
    switch (m.code) {
      case 'access_denied': {
        const pw = window.prompt('This server needs a password:');
        if (pw !== null) {
          sessionStorage.setItem(ACCESS_KEY, pw);
          void this.connect(this.name.value);
        } else {
          this.statusText.value = 'This server needs a password.';
        }
        return;
      }
      case 'password_required':
      case 'wrong_password': {
        const lobbyId = this.joinTarget;
        if (lobbyId) this.passwordPrompt.value = { lobbyId, wrong: m.code === 'wrong_password' };
        return;
      }
      case 'lobby_not_found':
        if (lobbyIdFromUrl()) history.replaceState(null, '', '/');
        this.toast(m.message, 'error');
        return;
      default:
        if (m.fatal) this.statusText.value = m.message;
        else this.toast(m.message, 'error');
    }
  }

  // ---- match view ---------------------------------------------------------------------------

  private startGame(conn: ServerConnection, start: ServerMessageOf<'match.start'>): void {
    const playerId = this.playerId.value;
    const mode = CLIENT_MODES.get(start.modeId);
    if (!playerId) return;
    if (!mode) {
      this.toast(`This client doesn't know the mode "${start.modeId}". Reload the page.`, 'error');
      return;
    }
    this.stopGame();
    this.game = new OnlineGame(this.app, this.gameHost, conn, start, playerId, mode, {
      isHost: () => this.isHost(),
      onEndMatch: () => this.send({ type: 'lobby.endMatch' }),
      onLeave: () => this.send({ type: 'lobby.leave' }),
      openControls: () => (this.controlsOpen.value = true),
    });
    this.setCanvasVisible(true);
    this.inMatch.value = true;
  }

  private stopGame(): void {
    this.game?.destroy();
    this.game = null;
    this.setCanvasVisible(false);
    this.inMatch.value = false;
  }

  private setCanvasVisible(visible: boolean): void {
    this.gameHost.style.display = visible ? 'block' : 'none';
    if (visible) this.app.start();
    else this.app.stop();
  }
}
