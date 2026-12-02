import {
  eventsForTeam,
  snapshotAbilities,
  snapshotEntities,
  snapshotItems,
  snapshotTerrain,
  snapshotVision,
  KillTracker,
  type BotBrain,
  type Callout,
  type Combatant,
  type EntityId,
  type Command,
  type EntitySnapshot,
  type GameEventSnapshot,
  type InputMessage,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type ServerMessage,
  type Unit,
} from '@gandaland/engine';

/** Anything that can receive server messages (a WebSocket wrapper, or a fake in tests). */
export interface PlayerConnection {
  send(msg: ServerMessage): void;
  /** Bytes queued but not yet sent; snapshots are skipped for clients that fall behind. */
  readonly bufferedAmount: number;
  /** Close it (used when a resumed session replaces a stale connection). */
  close?(code: number, reason: string): void;
}

/** A detached player's connection: drops everything. */
const DETACHED: PlayerConnection = { send: () => {}, bufferedAmount: 0 };

export interface MatchRunnerOptions {
  matchId: string;
  modeId: string;
  tickRate: number;
  snapshotEvery: number;
  /** Called once when the controller reports a result. The runner has already stopped. */
  onEnd?: (result: MatchResult) => void;
}

interface RunnerPlayer {
  id: PlayerId;
  conn: PlayerConnection;
  inputs: InputMessage[];
  /** Highest seq received (inputs with seq <= this are duplicates). */
  lastReceived: number;
  /** Highest seq applied; echoed to the client as `ack`. */
  ack: number;
  /** Start consuming inputs only once a small buffer has built up (absorbs jitter). */
  buffering: boolean;
  terrainVersion: number;
}

/** Inputs to collect before consuming them, and the backlog at which we consume two per tick. */
const INPUT_BUFFER = 1;
const INPUT_CATCH_UP = 4;
const INPUT_QUEUE_MAX = 32;
/** Skip snapshots to clients with this much unsent data. */
const MAX_BUFFERED_BYTES = 1_000_000;

/**
 * Runs one match: fixed-rate ticks, per-player input queues, and per-player snapshots.
 * Mode-agnostic: everything game-specific lives in the MatchController.
 */
export class MatchRunner {
  readonly tickMs: number;
  private readonly players = new Map<PlayerId, RunnerPlayer>();
  private readonly bots = new Map<PlayerId, BotBrain>();
  private readonly events: GameEventSnapshot[] = [];
  /** First blood, multi-kills and streaks for the whole match (they carry across rounds). */
  private readonly kills = new KillTracker();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private ended = false;

  constructor(
    readonly controller: MatchController,
    private readonly opts: MatchRunnerOptions,
  ) {
    this.tickMs = 1000 / opts.tickRate;
    const { events } = controller.world;
    events.on('damage', (e) => this.events.push({ type: 'damage', ...e }));
    events.on('death', (e) => {
      const playerOf = (id: EntityId | null): PlayerId | null =>
        id === null ? null : (controller.world.getUnit(id)?.playerId ?? null);
      this.events.push({
        type: 'death',
        ...e,
        callouts: this.callouts(e),
        victimPlayerId: playerOf(e.unitId),
        killerPlayerId: playerOf(e.killerId),
      });
    });
    events.on('cast', (e) => this.events.push({ type: 'cast', ...e }));
    events.on('effect', (e) => this.events.push({ type: 'effect', ...e }));
  }

  /** The announcer callouts a death earns its killer (none without a killer). */
  private callouts(e: { unitId: EntityId; killerId: EntityId | null }): Callout[] {
    const { world } = this.controller;
    const who = (id: EntityId): Combatant => {
      const unit = world.getUnit(id);
      return { id: unit?.playerId ?? `unit:${id}`, teamId: unit?.teamId ?? null };
    };
    if (e.killerId === null || e.killerId === e.unitId) {
      this.kills.died(who(e.unitId));
      return [];
    }
    return this.kills.kill(who(e.killerId), who(e.unitId), world.tick / this.opts.tickRate);
  }

  get playerCount(): number {
    return this.players.size;
  }

  has(id: PlayerId): boolean {
    return this.players.has(id);
  }

  /** A computer player: its brain thinks every tick instead of a connection sending inputs. */
  addBot(id: PlayerId, brain: BotBrain): void {
    this.bots.set(id, brain);
  }

  /**
   * A player's connection dropped. They stay in the match (their unit stops and idles) and
   * get nothing until `join` attaches a new connection.
   */
  detach(id: PlayerId): void {
    const p = this.players.get(id);
    if (!p) return;
    p.conn = DETACHED;
    p.inputs = [];
    p.buffering = true;
    const unit = this.controller.controlledUnit(id);
    if (unit) this.controller.world.commandStop(unit);
  }

  /**
   * Attach a player's connection (also re-attaches after `detach`: they get `match.start`
   * again and a fresh input sequence). The player must be in the controller's roster.
   */
  join(id: PlayerId, conn: PlayerConnection): void {
    this.players.set(id, {
      id,
      conn,
      inputs: [],
      lastReceived: -1,
      ack: -1,
      buffering: true,
      terrainVersion: -1,
    });
    const { world } = this.controller;
    const { seed: _seed, ...worldConfig } = world.config;
    conn.send({
      type: 'match.start',
      matchId: this.opts.matchId,
      modeId: this.opts.modeId,
      map: world.map,
      worldConfig,
      tickRate: this.opts.tickRate,
      snapshotEvery: this.opts.snapshotEvery,
      teams: world.teams.list(),
      players: this.controller.players(),
    });
    this.broadcastPlayers();
  }

  leave(id: PlayerId): void {
    const wasPlayer = this.players.delete(id);
    const wasBot = this.bots.delete(id);
    if (!wasPlayer && !wasBot) return;
    this.controller.onPlayerLeave(id);
    this.broadcastPlayers();
  }

  receiveInput(id: PlayerId, input: InputMessage): void {
    const p = this.players.get(id);
    if (!p || input.seq <= p.lastReceived) return;
    p.lastReceived = input.seq;
    p.inputs.push(input);
    if (p.inputs.length > INPUT_QUEUE_MAX) p.inputs.shift();
  }

  receiveModeMessage(id: PlayerId, modeId: string, name: string, payload: unknown): void {
    if (!this.players.has(id) || modeId !== this.opts.modeId) return;
    this.controller.onModeMessage(id, name, payload);
  }

  start(): void {
    if (this.running || this.ended) return;
    this.running = true;
    let last = performance.now();
    let acc = 0;
    const loop = (): void => {
      const now = performance.now();
      acc += Math.min(now - last, 250); // after a stall, don't try to catch up forever
      last = now;
      while (acc >= this.tickMs && this.running) {
        this.step();
        acc -= this.tickMs;
      }
      if (this.running) this.timer = setTimeout(loop, Math.max(1, this.tickMs - acc));
    };
    loop();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** One simulation tick. Public so tests can drive the runner deterministically. */
  step(): void {
    if (this.ended) return;
    const { world } = this.controller;
    const dt = 1 / this.opts.tickRate;
    for (const p of this.players.values()) this.consumeInputs(p);
    for (const [id, brain] of this.bots) {
      const unit = this.controller.controlledUnit(id);
      if (!unit?.alive) continue;
      const cmd = brain.think(world, unit, dt);
      if (cmd) this.apply(unit, cmd);
    }
    this.controller.tick(dt);
    const result = this.controller.result();
    if (result) {
      this.ended = true;
      this.stop();
      this.opts.onEnd?.(result);
      return;
    }
    if (world.tick % this.opts.snapshotEvery === 0) this.sendSnapshots();
  }

  private consumeInputs(p: RunnerPlayer): void {
    if (p.buffering) {
      if (p.inputs.length < INPUT_BUFFER) return;
      p.buffering = false;
    }
    const count = p.inputs.length > INPUT_CATCH_UP ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const input = p.inputs.shift();
      if (!input) return;
      p.ack = input.seq;
      const cmd = input.cmd;
      if (!cmd) continue;
      const unit = this.controller.controlledUnit(p.id);
      if (unit?.alive) this.apply(unit, cmd);
    }
  }

  /** A player's or bot's command for their unit. */
  private apply(unit: Unit, cmd: Command): void {
    const { world } = this.controller;
    // The ability system validates everything (cooldown, frozen, target, range).
    if (cmd.type === 'cast') world.abilities.cast(unit, cmd.slot, cmd.target);
    else if (cmd.type === 'use') world.items.use(unit, cmd.slot, cmd.target);
    else if (cmd.type === 'move') world.commandMove(unit, { x: cmd.x, y: cmd.y });
    else world.commandStop(unit);
  }

  private sendSnapshots(): void {
    const { world } = this.controller;
    // What each team may see (invisible enemies and, with fog of war, everything of theirs
    // outside the team's vision are left out), built once per team.
    interface TeamView {
      entities: EntitySnapshot[];
      events: GameEventSnapshot[];
      vision?: [number, number, number][];
    }
    const events = this.events.splice(0);
    const byTeam = new Map<string, TeamView>();
    const viewFor = (teamId: string | null): TeamView => {
      const key = teamId ?? '';
      let view = byTeam.get(key);
      if (!view) {
        view = {
          entities: snapshotEntities(world, { teamId }),
          events: eventsForTeam(world, events, teamId),
          ...(world.config.fogOfWar ? { vision: snapshotVision(world, teamId) } : {}),
        };
        byTeam.set(key, view);
      }
      return view;
    };
    for (const p of this.players.values()) {
      if (p.conn.bufferedAmount > MAX_BUFFERED_BYTES) continue;
      const terrainChanged = p.terrainVersion !== world.terrain.version;
      p.terrainVersion = world.terrain.version;
      const unit = this.controller.controlledUnit(p.id);
      // Players without a unit spectate and see everything (so may players the mode says are
      // out, like a Lava Arena team that's out of the round).
      const spectating = !unit || (this.controller.seesEverything?.(p.id) ?? false);
      const view = spectating
        ? { entities: snapshotEntities(world), events }
        : viewFor(unit.teamId);
      p.conn.send({
        type: 'snapshot',
        tick: world.tick,
        ack: p.ack,
        you: unit?.id ?? null,
        abilities: unit ? snapshotAbilities(world, unit) : [],
        items: unit ? snapshotItems(world, unit) : [],
        entities: view.entities,
        ...(view.vision ? { vision: view.vision } : {}),
        ...(terrainChanged ? { terrain: snapshotTerrain(world.terrain) } : {}),
        events: view.events,
        mode: this.controller.serializeForPlayer(p.id),
      });
    }
  }

  private broadcastPlayers(): void {
    const msg: ServerMessage = {
      type: 'match.players',
      teams: this.controller.world.teams.list(),
      players: this.controller.players(),
    };
    for (const p of this.players.values()) p.conn.send(msg);
  }
}
