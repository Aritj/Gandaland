import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  BOT_NAMES,
  NET_LIMITS,
  PLAYER_COLORS,
  READY_CHECK_MS,
  Rng,
  type ChatMessage,
  type ErrorCode,
  type LobbyInfo,
  type LobbySummary,
  type MatchContext,
  type MatchResult,
  type ModeRegistry,
  type PlayerId,
  type ReadyCheckAnswer,
  type ServerGameMode,
  type ServerMessage,
  type TeamConfig,
  type TeamId,
} from '@gandaland/engine';
import { MatchRunner } from '../match/match-runner.js';
import { sanitizeText } from '../security/sanitize.js';
import { NO_CONNECTION, PlayerSession } from '../session.js';
import { balanceTeams, reconcileTeams, shuffleTeams, startProblem } from './teams.js';

export class LobbyError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LobbyError';
  }
}

interface Member {
  session: PlayerSession;
  color: number;
  teamId: TeamId | null;
  ready: boolean;
  /** Their answer to the current or last ready check (null: not asked). */
  answer: ReadyCheckAnswer | null;
}

export interface LobbyHooks {
  /** Anything in the lobby summary changed (lobby list needs an update). */
  changed(lobby: Lobby): void;
  /** A member left or was kicked; the session is back on the landing page. */
  memberRemoved(lobby: Lobby, session: PlayerSession): void;
  /** Last member left. */
  empty(lobby: Lobby): void;
}

export interface LobbyOptions {
  id: string;
  name: string;
  passwordHash: string | null;
  mode: ServerGameMode<unknown>;
  settings: unknown;
  modes: ModeRegistry<ServerGameMode<unknown>>;
  tickRate: number;
  snapshotEvery: number;
}

const CHAT_HISTORY = 50;

export class Lobby {
  readonly id: string;
  private name: string;
  private readonly passwordHash: string | null;
  private mode: ServerGameMode<unknown>;
  private settings: unknown;
  private teamConfig: TeamConfig;
  private hostId: PlayerId | null = null;
  /** Insertion order = join order. */
  private readonly members = new Map<PlayerId, Member>();
  private readonly chatLog: ChatMessage[] = [];
  private runner: MatchRunner | null = null;
  private matchCount = 0;
  private readonly rng = new Rng();
  /** The current or last ready check; `timer` is null once it's over. */
  private readyCheck: {
    startedBy: PlayerId;
    endsAt: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;

  constructor(
    private readonly opts: LobbyOptions,
    private readonly hooks: LobbyHooks,
  ) {
    this.id = opts.id;
    this.name = opts.name;
    this.passwordHash = opts.passwordHash;
    this.mode = opts.mode;
    this.settings = opts.settings;
    this.teamConfig = this.mode.teamConfig(this.settings);
  }

  get size(): number {
    return this.members.size;
  }

  get inMatch(): boolean {
    return this.runner !== null;
  }

  get hasPassword(): boolean {
    return this.passwordHash !== null;
  }

  get isFull(): boolean {
    return this.members.size >= this.mode.maxPlayers;
  }

  async verifyPassword(password: string): Promise<boolean> {
    return this.passwordHash === null || bcrypt.compare(password, this.passwordHash);
  }

  summary(): LobbySummary {
    return {
      id: this.id,
      name: this.name,
      modeId: this.mode.id,
      modeName: this.mode.name,
      format: this.mode.formatLabel(this.settings),
      players: this.members.size,
      maxPlayers: this.mode.maxPlayers,
      locked: this.hasPassword,
      inMatch: this.inMatch,
    };
  }

  info(): LobbyInfo {
    const members = [...this.members.values()];
    return {
      id: this.id,
      name: this.name,
      hasPassword: this.hasPassword,
      hostId: this.hostId ?? '',
      modeId: this.mode.id,
      settings: this.settings,
      format: this.teamConfig.format,
      teams: this.teamConfig.teams.map((t) => ({ ...t })),
      allowTeamPick: this.teamConfig.allowTeamPick,
      minPlayers: this.mode.minPlayers,
      maxPlayers: this.mode.maxPlayers,
      members: members.map((m) => ({
        id: m.session.id,
        name: m.session.name,
        color: m.color,
        teamId: m.teamId,
        ready: m.ready,
        away: m.session.away,
        bot: m.session.bot,
        readyCheck: m.answer,
      })),
      inMatch: this.inMatch,
      startProblem: this.startProblem(),
      readyCheck: this.readyCheck && {
        startedBy: this.readyCheck.startedBy,
        msLeft: this.readyCheck.timer ? Math.max(0, this.readyCheck.endsAt - Date.now()) : 0,
      },
    };
  }

  /** Stop timers (the server is shutting down, or the lobby is gone). */
  dispose(): void {
    this.clearReadyCheck();
  }

  // ---- membership ---------------------------------------------------------------------------

  addMember(session: PlayerSession): void {
    const used = new Set([...this.members.values()].map((m) => m.color));
    const color = PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0] ?? 0xffffff;
    this.members.set(session.id, {
      session,
      color,
      teamId: null,
      ready: false,
      // Joining during a ready check: you're asked too.
      answer: this.readyCheckRunning ? 'pending' : null,
    });
    this.hostId ??= session.id;
    this.reconcileTeams();
    for (const msg of this.chatLog) session.send({ type: 'chat.message', ...msg });
    this.system(`${session.name} joined`);
    this.broadcastState();
  }

  /** A member's connection dropped: hold their place (and their wizard, idle) for now. */
  memberAway(playerId: PlayerId): void {
    const member = this.members.get(playerId);
    if (!member) return;
    this.runner?.detach(playerId);
    this.system(`${member.session.name} lost connection…`);
    this.broadcastState();
  }

  /** A member reconnected: send them the lobby, chat history and the running match. */
  memberBack(session: PlayerSession): void {
    if (!this.members.has(session.id)) return;
    for (const msg of this.chatLog) session.send({ type: 'chat.message', ...msg });
    this.system(`${session.name} reconnected`);
    this.broadcastState();
    if (this.runner?.has(session.id)) this.runner.join(session.id, session.conn);
  }

  removeMember(playerId: PlayerId, reason: 'left' | 'kicked'): void {
    const member = this.members.get(playerId);
    if (!member) return;
    this.members.delete(playerId);
    this.runner?.leave(playerId);
    member.session.send({ type: 'lobby.left', reason });
    this.hooks.memberRemoved(this, member.session);

    // Bots don't keep a lobby alive on their own.
    const humans = [...this.members.values()].filter((m) => !m.session.bot);
    if (humans.length === 0) {
      for (const bot of [...this.members.keys()]) this.members.delete(bot);
      this.runner?.stop();
      this.runner = null;
      this.dispose();
      this.hooks.empty(this);
      return;
    }
    const name = member.session.name;
    if (this.hostId === playerId) {
      const next = humans[0] as Member;
      this.hostId = next.session.id;
      this.system(`${name} left; ${next.session.name} is now the host`);
    } else if (member.session.bot) {
      this.system(`${name} was removed`);
    } else {
      this.system(`${name} ${reason === 'kicked' ? 'was kicked' : 'left'}`);
    }
    this.reconcileTeams();
    if (!this.settleReadyCheck()) this.broadcastState();
  }

  /** Host: add a computer player (modes with `bots` only). Remove it with `kick`. */
  addBot(by: PlayerId): void {
    this.requireHost(by);
    this.requireNotInMatch();
    if (!this.mode.bots || !this.mode.createBot) {
      throw new LobbyError('invalid_settings', `${this.mode.name} doesn't have bots`);
    }
    if (this.isFull) throw new LobbyError('lobby_full', 'The lobby is full');
    const taken = new Set([...this.members.values()].map((m) => m.session.name));
    const name =
      BOT_NAMES.find((n) => !taken.has(n)) ??
      `Bot ${[...this.members.values()].filter((m) => m.session.bot).length + 1}`;
    const bot = new PlayerSession(`bot-${randomUUID().slice(0, 8)}`, name, NO_CONNECTION, true);
    bot.lobby = this;
    this.addMember(bot);
    const member = this.members.get(bot.id);
    if (member) {
      member.ready = true; // bots are always ready
      if (member.answer) member.answer = 'accepted';
    }
    this.broadcastState();
  }

  // ---- host actions ---------------------------------------------------------------------------

  updateSettings(by: PlayerId, modeId: string, raw: unknown): void {
    this.requireHost(by);
    this.requireNotInMatch();
    const mode = this.opts.modes.get(modeId);
    if (!mode) throw new LobbyError('unknown_mode', `Unknown game mode "${modeId}"`);
    const parsed = mode.settings.parse(raw);
    if (!parsed.ok) throw new LobbyError('invalid_settings', parsed.error);
    this.mode = mode;
    this.settings = parsed.value;
    this.teamConfig = mode.teamConfig(parsed.value);
    if (!mode.bots) {
      for (const m of [...this.members.values()]) {
        if (m.session.bot) this.removeMember(m.session.id, 'kicked');
      }
    }
    for (const m of this.members.values()) m.ready = m.session.bot;
    this.clearReadyCheck(); // everyone's ready flags were just reset
    this.reconcileTeams();
    this.broadcastState();
  }

  /**
   * Host: ask everyone whether they're ready. Each player gets a prompt; answering sets their
   * `ready` flag. The host and bots count as accepted. Players who haven't answered after
   * `READY_CHECK_MS` count as declined.
   */
  startReadyCheck(by: PlayerId): void {
    this.requireHost(by);
    this.requireNotInMatch();
    if (this.readyCheckRunning) {
      throw new LobbyError('ready_check_running', 'A ready check is already running');
    }
    this.clearReadyCheck();
    for (const m of this.members.values()) {
      const asked = !m.session.bot && m.session.id !== by;
      m.answer = asked ? 'pending' : 'accepted';
      if (asked) m.ready = false;
    }
    this.readyCheck = {
      startedBy: by,
      endsAt: Date.now() + READY_CHECK_MS,
      timer: setTimeout(() => this.endReadyCheck(), READY_CHECK_MS),
    };
    this.system(`${this.member(by).session.name} started a ready check`);
    if (!this.settleReadyCheck()) this.broadcastState();
  }

  movePlayer(by: PlayerId, target: PlayerId, teamId: TeamId | null): void {
    this.requireHost(by);
    this.assignTeam(target, teamId);
  }

  arrangeTeams(by: PlayerId, how: 'shuffle' | 'balance'): void {
    this.requireHost(by);
    this.requireNotInMatch();
    if (this.teamConfig.format !== 'teams') return;
    const ids = [...this.members.keys()];
    const result =
      how === 'shuffle'
        ? shuffleTeams(ids, this.teamConfig.teams, this.rng)
        : balanceTeams(ids, this.teamConfig.teams);
    for (const [id, teamId] of result) {
      const m = this.members.get(id);
      if (m) m.teamId = teamId;
    }
    this.broadcastState();
  }

  kick(by: PlayerId, target: PlayerId): void {
    this.requireHost(by);
    if (target === by) throw new LobbyError('invalid_message', "You can't kick yourself");
    if (!this.members.has(target)) throw new LobbyError('not_in_lobby', 'No such player');
    this.removeMember(target, 'kicked');
  }

  transferHost(by: PlayerId, target: PlayerId): void {
    this.requireHost(by);
    const member = this.members.get(target);
    if (!member) throw new LobbyError('not_in_lobby', 'No such player');
    if (member.session.bot) throw new LobbyError('not_host', 'Bots can’t host');
    this.hostId = target;
    member.ready = false;
    this.system(`${member.session.name} is now the host`);
    this.broadcastState();
  }

  start(by: PlayerId): void {
    this.requireHost(by);
    this.requireNotInMatch();
    const problem = this.startProblem();
    if (problem) throw new LobbyError('cannot_start', problem);

    const controller = this.mode.createMatch(this.matchContext(), this.settings);
    const runner = new MatchRunner(controller, {
      matchId: `${this.id}-${++this.matchCount}`,
      modeId: this.mode.id,
      tickRate: this.opts.tickRate,
      snapshotEvery: this.opts.snapshotEvery,
      onEnd: (result) => this.finishMatch(result),
    });
    this.runner = runner;
    for (const m of this.members.values()) {
      const brain = m.session.bot
        ? this.mode.createBot?.(controller, m.session.id, this.settings)
        : undefined;
      if (brain) runner.addBot(m.session.id, brain);
      else runner.join(m.session.id, m.session.conn);
    }
    runner.start();
    this.clearReadyCheck();
    this.system(`Match started: ${this.mode.name} (${this.mode.formatLabel(this.settings)})`);
    this.broadcastState();
  }

  endMatch(by: PlayerId): void {
    this.requireHost(by);
    if (!this.runner) throw new LobbyError('not_ready', 'No match is running');
    this.finishMatch({ reason: 'ended-by-host', winnerTeamIds: [] });
  }

  // ---- member actions ---------------------------------------------------------------------------

  setTeam(by: PlayerId, teamId: TeamId | null): void {
    if (!this.teamConfig.allowTeamPick && by !== this.hostId) {
      throw new LobbyError('not_host', 'The host assigns teams in this lobby');
    }
    this.assignTeam(by, teamId);
  }

  /** Also the answer to a ready check (and changes it later on, too). */
  setReady(by: PlayerId, ready: boolean): void {
    this.requireNotInMatch();
    const m = this.member(by);
    m.ready = ready;
    if (m.answer) m.answer = ready ? 'accepted' : 'declined';
    if (!this.settleReadyCheck()) this.broadcastState();
  }

  setColor(by: PlayerId, color: number): void {
    this.requireNotInMatch();
    if (!PLAYER_COLORS.includes(color))
      throw new LobbyError('invalid_color', 'Pick a color from the palette');
    const taken = [...this.members.values()].some((m) => m.color === color && m.session.id !== by);
    if (taken) throw new LobbyError('invalid_color', 'That color is taken');
    this.member(by).color = color;
    this.broadcastState();
  }

  chat(by: PlayerId, channel: 'all' | 'team', raw: string): void {
    const member = this.member(by);
    const text = sanitizeText(raw, NET_LIMITS.maxChatLength);
    if (!text) return;
    const teamOf = (m: Member): TeamId | null =>
      this.teamConfig.format === 'teams' ? m.teamId : null;
    // In FFA there are no teammates, so "team" chat goes to everyone.
    const toTeam = channel === 'team' && teamOf(member) !== null;
    const msg: ChatMessage = {
      channel: toTeam ? 'team' : 'all',
      fromId: by,
      fromName: member.session.name,
      text,
      ts: Date.now(),
    };
    for (const m of this.members.values()) {
      if (!toTeam || teamOf(m) === teamOf(member)) m.session.send({ type: 'chat.message', ...msg });
    }
    if (!toTeam) this.remember(msg);
  }

  // ---- in-match routing ---------------------------------------------------------------------------

  get matchRunner(): MatchRunner | null {
    return this.runner;
  }

  // ---- internals ---------------------------------------------------------------------------

  private finishMatch(result: MatchResult): void {
    const runner = this.runner;
    if (!runner) return;
    runner.stop();
    this.runner = null;
    for (const m of this.members.values()) {
      m.ready = m.session.bot;
      m.session.send({ type: 'match.end', result });
    }
    this.system(result.reason === 'ended-by-host' ? 'The host ended the match' : 'Match over');
    this.broadcastState();
  }

  private get readyCheckRunning(): boolean {
    return !!this.readyCheck?.timer;
  }

  /** Everyone has answered the running ready check: end it now. Returns whether it ended. */
  private settleReadyCheck(): boolean {
    if (!this.readyCheckRunning) return false;
    if ([...this.members.values()].some((m) => m.answer === 'pending')) return false;
    this.endReadyCheck();
    return true;
  }

  /** Time's up (or everyone answered): no answer counts as declined. Answers stay shown. */
  private endReadyCheck(): void {
    const check = this.readyCheck;
    if (!check?.timer) return;
    clearTimeout(check.timer);
    check.timer = null;
    const notReady: string[] = [];
    for (const m of this.members.values()) {
      if (m.answer === 'pending') m.answer = 'declined';
      if (m.answer === 'declined') notReady.push(m.session.name);
    }
    this.system(
      notReady.length === 0
        ? 'Ready check: everyone is ready'
        : `Ready check: not ready: ${notReady.join(', ')}`,
    );
    this.broadcastState();
  }

  /** Forget the ready check (a match started, or the settings changed). */
  private clearReadyCheck(): void {
    if (this.readyCheck?.timer) clearTimeout(this.readyCheck.timer);
    this.readyCheck = null;
    for (const m of this.members.values()) m.answer = null;
  }

  private matchContext(): MatchContext {
    const members = [...this.members.values()];
    const friendlyFire = { ...this.teamConfig.friendlyFire };
    const seed = Math.floor(Math.random() * 2 ** 31);
    if (this.teamConfig.format === 'ffa') {
      return {
        teams: members.map((m) => ({
          id: `p:${m.session.id}`,
          name: m.session.name,
          color: m.color,
        })),
        players: members.map((m) => ({
          id: m.session.id,
          name: m.session.name,
          teamId: `p:${m.session.id}`,
          color: m.color,
          ...(m.session.bot ? { bot: true } : {}),
        })),
        friendlyFire,
        seed,
      };
    }
    const slots = this.teamConfig.teams.filter((t) => members.some((m) => m.teamId === t.id));
    return {
      teams: slots.map(({ id, name, color }) => ({ id, name, color })),
      players: members.map((m) => {
        const team = slots.find((t) => t.id === m.teamId);
        if (!team) throw new LobbyError('cannot_start', 'Everyone needs a team');
        return {
          id: m.session.id,
          name: m.session.name,
          teamId: team.id,
          color: team.color,
          ...(m.session.bot ? { bot: true } : {}),
        };
      }),
      friendlyFire,
      seed,
    };
  }

  private startProblem(): string | null {
    if (this.inMatch) return 'A match is in progress';
    const away = [...this.members.values()].find((m) => m.session.away);
    if (away) return `Waiting for ${away.session.name} to reconnect`;
    return startProblem({
      format: this.teamConfig.format,
      teams: this.teamConfig.teams,
      members: [...this.members.values()].map((m) => ({
        id: m.session.id,
        teamId: m.teamId,
        ready: m.ready,
      })),
      hostId: this.hostId ?? '',
      minPlayers: this.mode.minPlayers,
      maxPlayers: this.mode.maxPlayers,
    });
  }

  private assignTeam(target: PlayerId, teamId: TeamId | null): void {
    this.requireNotInMatch();
    if (this.teamConfig.format !== 'teams') {
      throw new LobbyError('invalid_team', 'This lobby has no teams');
    }
    const member = this.member(target);
    if (teamId !== null) {
      const team = this.teamConfig.teams.find((t) => t.id === teamId);
      if (!team) throw new LobbyError('invalid_team', 'No such team');
      const count = [...this.members.values()].filter(
        (m) => m.teamId === teamId && m !== member,
      ).length;
      if (count >= team.size) throw new LobbyError('invalid_team', `${team.name} is full`);
    }
    member.teamId = teamId;
    this.broadcastState();
  }

  private reconcileTeams(): void {
    if (this.teamConfig.format !== 'teams') {
      for (const m of this.members.values()) m.teamId = null;
      return;
    }
    const current = new Map([...this.members].map(([id, m]) => [id, m.teamId]));
    const result = reconcileTeams([...this.members.keys()], this.teamConfig.teams, current);
    for (const [id, teamId] of result) {
      const m = this.members.get(id);
      if (m) m.teamId = teamId;
    }
  }

  private member(id: PlayerId): Member {
    const m = this.members.get(id);
    if (!m) throw new LobbyError('not_in_lobby', 'You are not in this lobby');
    return m;
  }

  private requireHost(by: PlayerId): void {
    if (by !== this.hostId) throw new LobbyError('not_host', 'Only the host can do that');
  }

  private requireNotInMatch(): void {
    if (this.inMatch) throw new LobbyError('in_match', 'Not while a match is running');
  }

  private system(text: string): void {
    const msg: ChatMessage = {
      channel: 'system',
      fromId: null,
      fromName: '',
      text,
      ts: Date.now(),
    };
    this.broadcast({ type: 'chat.message', ...msg });
    this.remember(msg);
  }

  private remember(msg: ChatMessage): void {
    this.chatLog.push(msg);
    if (this.chatLog.length > CHAT_HISTORY) this.chatLog.shift();
  }

  private broadcast(msg: ServerMessage): void {
    for (const m of this.members.values()) m.session.send(msg);
  }

  private broadcastState(): void {
    this.broadcast({ type: 'lobby.state', lobby: this.info() });
    this.hooks.changed(this);
  }
}
