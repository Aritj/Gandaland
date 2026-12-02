import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  NET_LIMITS,
  type LobbySummary,
  type ModeRegistry,
  type ServerGameMode,
} from '@gandaland/engine';
import type { PlayerConnection } from '../match/match-runner.js';
import { sanitizeText } from '../security/sanitize.js';
import type { PlayerSession } from '../session.js';
import { Lobby, LobbyError, type LobbyHooks } from './lobby.js';

export interface LobbyManagerOptions {
  modes: ModeRegistry<ServerGameMode<unknown>>;
  maxLobbies: number;
  tickRate: number;
  snapshotEvery: number;
  /** How long a disconnected player's place is held for a resume (0: remove right away). */
  reconnectGraceMs?: number;
  /** bcrypt work factor (lower in tests). */
  bcryptRounds?: number;
}

/** Unambiguous characters for short, shareable lobby ids. */
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const LIST_THROTTLE_MS = 250;

export class LobbyManager {
  private readonly lobbies = new Map<string, Lobby>();
  private readonly sessions = new Set<PlayerSession>();
  private readonly byToken = new Map<string, PlayerSession>();
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly hooks: LobbyHooks = {
    changed: () => this.scheduleListBroadcast(),
    memberRemoved: (_lobby, session) => {
      session.lobby = null;
      this.sendList(session);
    },
    empty: (lobby) => {
      this.lobbies.delete(lobby.id);
      this.scheduleListBroadcast();
    },
  };

  constructor(private readonly opts: LobbyManagerOptions) {}

  get lobbyCount(): number {
    return this.lobbies.size;
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  get(id: string): Lobby | undefined {
    return this.lobbies.get(id);
  }

  connect(session: PlayerSession): void {
    this.sessions.add(session);
    this.byToken.set(session.resumeToken, session);
    this.sendList(session);
  }

  /**
   * A connection closed. If it was the session's current one, the player is marked away and
   * keeps their place for the grace period; a resume within it picks everything back up.
   */
  disconnect(session: PlayerSession, conn: PlayerConnection): void {
    if (session.closed || !session.isUsing(conn)) return; // already replaced by a resume
    session.detach();
    const grace = this.opts.reconnectGraceMs ?? 0;
    if (grace <= 0) return this.end(session);
    session.lobby?.memberAway(session.id);
    session.graceTimer = setTimeout(() => this.end(session), grace);
  }

  /**
   * Pick up a session by its resume token on a new connection (replacing an old connection
   * that hasn't noticed it's dead yet). Null if there's no such session any more. Call
   * `restore` after sending `welcome`.
   */
  resume(token: string, conn: PlayerConnection): PlayerSession | null {
    const session = this.byToken.get(token);
    if (!session || session.closed) return null;
    if (session.graceTimer) clearTimeout(session.graceTimer);
    session.graceTimer = null;
    if (!session.away) session.conn.close?.(4009, 'replaced by a new connection');
    session.attach(conn);
    return session;
  }

  /** Send a resumed player their lobby (and match), or the lobby list. */
  restore(session: PlayerSession): void {
    if (session.lobby) session.lobby.memberBack(session);
    else this.sendList(session);
  }

  /** The player is gone for good. */
  private end(session: PlayerSession): void {
    if (session.graceTimer) clearTimeout(session.graceTimer);
    session.graceTimer = null;
    session.lobby?.removeMember(session.id, 'left');
    session.closed = true;
    this.sessions.delete(session);
    this.byToken.delete(session.resumeToken);
  }

  list(): LobbySummary[] {
    return [...this.lobbies.values()].map((l) => l.summary());
  }

  sendList(session: PlayerSession): void {
    session.send({ type: 'lobby.list', lobbies: this.list() });
  }

  async create(
    session: PlayerSession,
    req: { name: string; password?: string | undefined; modeId: string; settings: unknown },
  ): Promise<void> {
    if (session.lobby) throw new LobbyError('already_in_lobby', 'Leave your current lobby first');
    if (this.lobbies.size >= this.opts.maxLobbies) {
      throw new LobbyError('too_many_lobbies', 'The server has too many lobbies right now');
    }
    const mode = this.opts.modes.get(req.modeId);
    if (!mode) throw new LobbyError('unknown_mode', `Unknown game mode "${req.modeId}"`);
    const settings = mode.settings.parse(req.settings);
    if (!settings.ok) throw new LobbyError('invalid_settings', settings.error);

    const name =
      sanitizeText(req.name, NET_LIMITS.maxLobbyNameLength) ||
      sanitizeText(`${session.name}'s lobby`, NET_LIMITS.maxLobbyNameLength);
    const password = req.password ?? '';
    const passwordHash =
      password.length > 0 ? await bcrypt.hash(password, this.opts.bcryptRounds ?? 10) : null;
    // The player may have disconnected or joined elsewhere while we were hashing.
    if (session.closed || session.lobby) return;
    if (this.lobbies.size >= this.opts.maxLobbies) {
      throw new LobbyError('too_many_lobbies', 'The server has too many lobbies right now');
    }

    const lobby = new Lobby(
      {
        id: this.newId(),
        name,
        passwordHash,
        mode,
        settings: settings.value,
        modes: this.opts.modes,
        tickRate: this.opts.tickRate,
        snapshotEvery: this.opts.snapshotEvery,
      },
      this.hooks,
    );
    this.lobbies.set(lobby.id, lobby);
    session.lobby = lobby;
    lobby.addMember(session);
  }

  async join(session: PlayerSession, lobbyId: string, password: string | undefined): Promise<void> {
    if (session.lobby) throw new LobbyError('already_in_lobby', 'Leave your current lobby first');
    const lobby = this.joinable(lobbyId);
    if (lobby.hasPassword) {
      if (!password) throw new LobbyError('password_required', 'This lobby needs a password');
      if (!(await lobby.verifyPassword(password))) {
        throw new LobbyError('wrong_password', 'Wrong password');
      }
    }
    if (session.closed || session.lobby) return;
    this.joinable(lobbyId); // re-check: the lobby may have filled up or started meanwhile
    session.lobby = lobby;
    lobby.addMember(session);
  }

  leave(session: PlayerSession): void {
    if (!session.lobby) throw new LobbyError('not_in_lobby', 'You are not in a lobby');
    session.lobby.removeMember(session.id, 'left');
  }

  shutdown(): void {
    if (this.listTimer) clearTimeout(this.listTimer);
    for (const lobby of this.lobbies.values()) {
      lobby.matchRunner?.stop();
      lobby.dispose();
    }
    for (const s of this.sessions) if (s.graceTimer) clearTimeout(s.graceTimer);
  }

  private joinable(lobbyId: string): Lobby {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) throw new LobbyError('lobby_not_found', 'That lobby no longer exists');
    if (lobby.inMatch)
      throw new LobbyError('in_match', 'That lobby is in a match; try again after it');
    if (lobby.isFull) throw new LobbyError('lobby_full', 'That lobby is full');
    return lobby;
  }

  private scheduleListBroadcast(): void {
    if (this.listTimer) return;
    this.listTimer = setTimeout(() => {
      this.listTimer = null;
      const msg = { type: 'lobby.list' as const, lobbies: this.list() };
      for (const s of this.sessions) if (!s.lobby) s.send(msg);
    }, LIST_THROTTLE_MS);
  }

  private newId(): string {
    for (;;) {
      let id = '';
      for (let i = 0; i < 6; i++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
      if (!this.lobbies.has(id)) return id;
    }
  }
}
