import {
  snapshotAbilities,
  snapshotEntities,
  snapshotTerrain,
  type EntitySnapshot,
  type GameEventSnapshot,
  type InputMessage,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type ServerMessage,
} from '@gandaland/engine';

/** Anything that can receive server messages (a WebSocket wrapper, or a fake in tests). */
export interface PlayerConnection {
  send(msg: ServerMessage): void;
  /** Bytes queued but not yet sent; snapshots are skipped for clients that fall behind. */
  readonly bufferedAmount: number;
}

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
  private readonly events: GameEventSnapshot[] = [];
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
    events.on('death', (e) => this.events.push({ type: 'death', ...e }));
    events.on('cast', (e) => this.events.push({ type: 'cast', ...e }));
    events.on('effect', (e) => this.events.push({ type: 'effect', ...e }));
  }

  get playerCount(): number {
    return this.players.size;
  }

  has(id: PlayerId): boolean {
    return this.players.has(id);
  }

  /** Attach a player's connection. The player must be in the controller's roster already. */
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
    if (!this.players.delete(id)) return;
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
    for (const p of this.players.values()) this.consumeInputs(p);
    this.controller.tick(1 / this.opts.tickRate);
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
      if (!unit?.alive) continue;
      const { world } = this.controller;
      // The ability system validates everything (cooldown, frozen, target, range).
      if (cmd.type === 'cast') world.abilities.cast(unit, cmd.slot, cmd.target);
      else if (cmd.type === 'move') world.commandMove(unit, { x: cmd.x, y: cmd.y });
      else world.commandStop(unit);
    }
  }

  private sendSnapshots(): void {
    const { world } = this.controller;
    // What each team may see (invisible enemies are left out), built once per team.
    const byTeam = new Map<string, EntitySnapshot[]>();
    const entitiesFor = (teamId: string | null): EntitySnapshot[] => {
      const key = teamId ?? '';
      let list = byTeam.get(key);
      if (!list) byTeam.set(key, (list = snapshotEntities(world, { teamId })));
      return list;
    };
    const events = this.events.splice(0);
    for (const p of this.players.values()) {
      if (p.conn.bufferedAmount > MAX_BUFFERED_BYTES) continue;
      const terrainChanged = p.terrainVersion !== world.terrain.version;
      p.terrainVersion = world.terrain.version;
      const unit = this.controller.controlledUnit(p.id);
      // Players without a unit spectate and see everything.
      const entities = unit ? entitiesFor(unit.teamId) : snapshotEntities(world);
      p.conn.send({
        type: 'snapshot',
        tick: world.tick,
        ack: p.ack,
        you: unit?.id ?? null,
        abilities: unit ? snapshotAbilities(world, unit) : [],
        entities,
        ...(terrainChanged ? { terrain: snapshotTerrain(world.terrain) } : {}),
        events,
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
