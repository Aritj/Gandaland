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
const CHAT_KEEP = 100;

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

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
  /** Set when a lobby join needs a password. */
  readonly passwordPrompt = signal<{ lobbyId: string; wrong: boolean } | null>(null);
  readonly toasts = signal<Toast[]>([]);

  private conn: ServerConnection | null = null;
  private game: OnlineGame | null = null;
  private pendingJoin: string | null = lobbyIdFromUrl();
  /** The lobby we last tried to join, so a password prompt knows which one it is for. */
  private joinTarget: string | null = null;
  private toastId = 0;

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

  async connect(name: string): Promise<void> {
    const trimmed = name.trim().slice(0, 20);
    if (!trimmed) return;
    localStorage.setItem(NAME_KEY, trimmed);
    this.name.value = trimmed;
    this.conn?.close();
    this.status.value = 'connecting';
    this.statusText.value = 'Connecting…';
    let conn: ServerConnection;
    try {
      conn = await ServerConnection.connect();
    } catch {
      this.status.value = 'disconnected';
      this.statusText.value = 'Could not reach the server.';
      return;
    }
    this.conn = conn;
    this.wire(conn);
    const accessPassword = sessionStorage.getItem(ACCESS_KEY);
    conn.send({
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      name: trimmed,
      ...(accessPassword ? { accessPassword } : {}),
    });
  }

  changeName(): void {
    this.conn?.close();
    this.conn = null;
    localStorage.removeItem(NAME_KEY);
    batch(() => {
      this.name.value = '';
      this.status.value = 'idle';
      this.lobby.value = null;
    });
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
      batch(() => {
        this.playerId.value = m.playerId;
        this.status.value = 'connected';
        this.statusText.value = '';
      });
      if (this.pendingJoin) {
        this.joinLobby(this.pendingJoin);
        this.pendingJoin = null;
      }
    });
    conn.on('lobby.list', (m) => (this.lobbies.value = m.lobbies));
    conn.on('lobby.state', (m) => {
      const first = this.lobby.value?.id !== m.lobby.id;
      this.lobby.value = m.lobby;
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
    conn.onClose = () => {
      if (this.conn !== conn) return; // replaced by a newer connection
      this.stopGame();
      batch(() => {
        this.status.value = 'disconnected';
        if (!this.statusText.value) this.statusText.value = 'Disconnected from the server.';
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
