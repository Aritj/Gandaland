import { Container, Graphics, type Application, type Ticker } from 'pixi.js';
import {
  LocalPredictor,
  SnapshotBuffer,
  Teams,
  TickClock,
  applyTerrainSnapshot,
  entityFromSnapshot,
  interpolateEntities,
  isUnit,
  lerp,
  parseMap,
  type Command,
  type Entity,
  type EntityId,
  type GameEventSnapshot,
  type PlayerId,
  type PlayerInfo,
  type ServerMessageOf,
  type SnapshotMessage,
  type TeamDef,
  type UnitSnapshot,
  type Vec2,
} from '@gandaland/engine';
import {
  Camera,
  DebugOverlay,
  EntityLayer,
  RenderRegistry,
  TerrainRenderer,
  obstacleRenderer,
  unitRenderer,
  type ClientGameMode,
  type ControlHint,
  type RenderContext,
} from '@gandaland/client-kit';
import type { ServerConnection } from '../net/connection.js';

const NO_PREVIOUS = new Map<EntityId, Vec2>();
const KILL_FEED_SECONDS = 6;

const GENERIC_HINTS: ControlHint[] = [
  { keys: ['Right-click'], text: 'move' },
  { keys: ['S'], text: 'stop' },
  { keys: ['K'], text: 'shove (debug)' },
  { keys: ['F3'], text: 'network stats' },
];

export interface OnlineGameOptions {
  isHost(): boolean;
  onEndMatch(): void;
  onLeave(): void;
}

/**
 * The in-match view for any mode: sends one input per tick, predicts the local unit,
 * interpolates everything else from server snapshots, and renders with the mode's renderers.
 */
export class OnlineGame {
  private readonly tickRate: number;
  private readonly tickSeconds: number;
  private readonly predictor: LocalPredictor;
  private readonly buffer = new SnapshotBuffer<SnapshotMessage>();
  private readonly clock: TickClock;
  private teams: Teams;
  private readonly players = new Map<PlayerId, PlayerInfo>();

  private seq = 0;
  private readonly commands: Command[] = [];
  private accumulator = 0;
  private elapsed = 0;
  private renderOffset: Vec2 = { x: 0, y: 0 };
  private latest: SnapshotMessage | null = null;
  private readonly entityCache = new Map<EntityId, Entity>();
  private respawnIn: number | null = null;
  private rtt = 0;
  private snapshotTimes: number[] = [];

  private readonly worldLayer = new Container();
  private readonly camera = new Camera(this.worldLayer);
  private readonly terrainView: TerrainRenderer;
  private readonly entities: EntityLayer;
  private readonly markers = new Graphics();
  private moveMarker: { pos: Vec2; age: number } | null = null;

  private readonly hud: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpLabel: HTMLDivElement;
  private readonly centerText: HTMLDivElement;
  private readonly killFeed: HTMLDivElement;
  private readonly endButton: HTMLButtonElement;
  private readonly debug: DebugOverlay;
  private readonly cleanups: (() => void)[] = [];
  private readonly onTick = (ticker: Ticker): void => this.frame(ticker.deltaMS / 1000);

  constructor(
    private readonly app: Application,
    host: HTMLElement,
    private readonly conn: ServerConnection,
    start: ServerMessageOf<'match.start'>,
    private readonly playerId: PlayerId,
    private readonly mode: ClientGameMode<unknown>,
    private readonly opts: OnlineGameOptions,
  ) {
    const map = parseMap(start.map);
    this.tickRate = start.tickRate;
    this.tickSeconds = 1 / start.tickRate;
    this.predictor = new LocalPredictor(map, start.worldConfig, this.tickSeconds);
    this.clock = new TickClock(start.tickRate, Math.max(3, start.snapshotEvery * 2 + 1));
    this.teams = new Teams(start.teams);
    this.setPlayers(start.teams, start.players);

    // --- rendering: generic defaults, then the mode's own render components
    const registry = new RenderRegistry('unit')
      .register('unit', unitRenderer)
      .register('obstacle', obstacleRenderer);
    mode.registerRenderers(registry);
    this.terrainView = new TerrainRenderer(
      this.predictor.world.terrain,
      map.size.width,
      map.size.height,
    );
    this.entities = new EntityLayer(registry);
    this.worldLayer.addChild(this.terrainView.root, this.markers, this.entities.root);
    app.stage.addChild(this.worldLayer);

    // --- HUD
    this.hud = document.createElement('div');
    this.hud.className = 'game-hud';
    this.hud.innerHTML = `
      <div class="hud-help"><b class="title"></b> <span class="sub"></span><div class="lines"></div></div>
      <div class="hud-menu"><button class="end">End match</button><button class="leave">Leave</button></div>
      <div class="hud-killfeed"></div>
      <div class="hud-center"></div>
      <div class="hud-bottom"><div class="hud-hp"><div></div></div><div class="hud-hp-label"></div></div>`;
    host.appendChild(this.hud);
    this.q('.title').textContent = `${mode.name}: ${map.name}`;
    this.q('.sub').textContent = `by ${map.author}`;
    const lines = this.q('.lines');
    for (const hint of [...GENERIC_HINTS, ...(mode.controlHints ?? [])]) {
      const row = document.createElement('div');
      for (const key of hint.keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        row.append(kbd, ' ');
      }
      row.append(hint.text);
      lines.append(row);
    }
    this.hpFill = this.q('.hud-hp > div');
    this.hpLabel = this.q('.hud-hp-label');
    this.centerText = this.q('.hud-center');
    this.killFeed = this.q('.hud-killfeed');
    this.endButton = this.q<HTMLButtonElement>('.end');
    this.endButton.addEventListener('click', () => {
      if (window.confirm('End the match for everyone and return to the lobby?')) opts.onEndMatch();
    });
    this.q<HTMLButtonElement>('.leave').addEventListener('click', () => {
      if (window.confirm('Leave the match and the lobby?')) opts.onLeave();
    });
    this.debug = new DebugOverlay(this.hud);

    // --- network
    this.cleanups.push(
      conn.on('snapshot', (s) => this.onSnapshot(s)),
      conn.on('match.players', (m) => this.setPlayers(m.teams, m.players)),
      conn.on('pong', (m) => (this.rtt = performance.now() - m.t)),
      conn.on('modeMessage', (m) => {
        if (m.modeId === mode.id) mode.onModeMessage?.(m.name, m.payload);
      }),
    );
    const ping = setInterval(() => conn.send({ type: 'ping', t: performance.now() }), 2000);
    this.cleanups.push(() => clearInterval(ping));
    conn.send({ type: 'ping', t: performance.now() });

    // --- input
    this.listen(app.canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(app.canvas, 'pointerdown', (e) => {
      if (e.button !== 2) return;
      const target = this.camera.screenToWorld({ x: e.offsetX, y: e.offsetY });
      this.commands.push({ type: 'move', x: target.x, y: target.y });
      this.moveMarker = { pos: target, age: 0 };
    });
    this.listen(window, 'keydown', (e) => this.onKey(e));

    // --- mode-specific UI and keys
    const detach = mode.attach?.({
      sendModeMessage: (name, payload) =>
        conn.send({ type: 'modeMessage', modeId: mode.id, name, payload: payload ?? null }),
      hud: this.hud,
      isHost: opts.isHost(),
    });
    if (detach) this.cleanups.push(detach);

    app.ticker.add(this.onTick);
  }

  destroy(): void {
    this.app.ticker.remove(this.onTick);
    for (const fn of this.cleanups) fn();
    this.app.stage.removeChild(this.worldLayer);
    this.worldLayer.destroy({ children: true });
    this.debug.destroy();
    this.hud.remove();
  }

  // ---- input --------------------------------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    if (e.repeat || e.target instanceof HTMLInputElement) return;
    switch (e.key.toLowerCase()) {
      case 's':
        this.commands.push({ type: 'stop' });
        this.moveMarker = null;
        break;
      case 'k':
        this.commands.push({ type: 'cast', slot: 0, target: { kind: 'self' } });
        break;
    }
  }

  // ---- network ------------------------------------------------------------------------------

  private setPlayers(teams: TeamDef[], players: PlayerInfo[]): void {
    this.teams = new Teams(teams);
    this.players.clear();
    for (const p of players) this.players.set(p.id, p);
  }

  private onSnapshot(s: SnapshotMessage): void {
    const now = performance.now();
    this.snapshotTimes.push(now);
    while (this.snapshotTimes.length > 0 && now - (this.snapshotTimes[0] ?? now) > 1000) {
      this.snapshotTimes.shift();
    }

    if (s.terrain) applyTerrainSnapshot(this.predictor.world.terrain, s.terrain);
    this.buffer.push(s);
    this.clock.onSnapshot(s.tick);
    this.latest = s;

    const mine = s.entities.find((e): e is UnitSnapshot => e.kind === 'unit' && e.id === s.you);
    const jump = this.predictor.reconcile(s.ack, mine ?? null);
    if (jump) {
      // Smooth small corrections; snap on big ones (respawn, teleport).
      const big = Math.hypot(jump.x, jump.y) > 80;
      this.renderOffset = big
        ? { x: 0, y: 0 }
        : { x: this.renderOffset.x + jump.x, y: this.renderOffset.y + jump.y };
    }

    const mode = s.mode as { respawnIn?: number | null } | undefined;
    this.respawnIn = mode?.respawnIn ?? null;
    for (const ev of s.events) this.onGameEvent(ev, s);
  }

  private onGameEvent(ev: GameEventSnapshot, s: SnapshotMessage): void {
    if (ev.type !== 'death') return;
    const name = (id: EntityId | null): string => {
      const e = s.entities.find((x) => x.id === id);
      if (!e || e.kind !== 'unit') return 'the environment';
      return e.player ? (this.players.get(e.player)?.name ?? 'Someone') : 'Dummy';
    };
    const victim = name(ev.unitId);
    const lava = ev.cause.startsWith('hazard:');
    const text =
      ev.killerId !== null
        ? `${name(ev.killerId)} ${lava ? 'sent' : 'took out'} ${victim}${lava ? ' into the lava' : ''}`
        : `${victim} ${lava ? 'melted' : 'died'}`;
    const line = document.createElement('div');
    line.textContent = text; // textContent: player names are never parsed as HTML
    this.killFeed.prepend(line);
    while (this.killFeed.childElementCount > 5) this.killFeed.lastElementChild?.remove();
    setTimeout(() => line.remove(), KILL_FEED_SECONDS * 1000);
  }

  // ---- frame --------------------------------------------------------------------------------

  private frame(dt: number): void {
    this.elapsed += dt;
    this.clock.advance(dt);

    this.accumulator += Math.min(dt, 0.25);
    while (this.accumulator >= this.tickSeconds) {
      this.accumulator -= this.tickSeconds;
      const seq = this.seq++;
      const cmd = this.commands.shift();
      this.conn.send(cmd ? { type: 'input', seq, cmd } : { type: 'input', seq });
      this.predictor.applyInput(seq, cmd);
    }
    const alpha = this.accumulator / this.tickSeconds;
    const decay = Math.exp(-15 * dt);
    this.renderOffset = { x: this.renderOffset.x * decay, y: this.renderOffset.y * decay };

    const visible = this.buildEntities(alpha);

    const { width, height } = this.app.screen;
    const { size } = this.predictor.world.map;
    this.camera.fit(size.width, size.height, width, height);
    this.camera.apply(width, height);

    const you = this.latest?.you ?? null;
    const youEntity = you !== null ? this.entityCache.get(you) : undefined;
    const ctx: RenderContext = {
      time: this.elapsed,
      dt,
      viewerTeamId: youEntity?.teamId ?? null,
      teams: this.teams,
    };
    this.terrainView.update(this.elapsed);
    this.entities.sync(visible, NO_PREVIOUS, 1, ctx);
    this.drawMarkers(dt);
    this.updateHud(youEntity);
  }

  /** Remote entities interpolated in the past; the local unit predicted in the present. */
  private buildEntities(alpha: number): Entity[] {
    const sample = this.buffer.sample(this.clock.renderTick());
    const snaps = sample
      ? interpolateEntities(sample.from.entities, sample.to.entities, sample.t)
      : [];
    const result: Entity[] = [];
    const seen = new Set<EntityId>();
    const you = this.latest?.you ?? null;

    for (const s of snaps) {
      if (s.id === you) continue;
      const e = entityFromSnapshot(s, this.entityCache.get(s.id));
      this.entityCache.set(s.id, e);
      result.push(e);
      seen.add(s.id);
    }

    const latestMine = this.latest?.entities.find((e) => e.id === you);
    const predicted = this.predictor.state;
    if (latestMine && predicted) {
      const e = entityFromSnapshot(latestMine, this.entityCache.get(latestMine.id));
      if (isUnit(e)) {
        const prev = this.predictor.previousPos ?? predicted.pos;
        const pos = lerp(prev, predicted.pos, alpha);
        e.pos = { x: pos.x + this.renderOffset.x, y: pos.y + this.renderOffset.y };
        e.facing = predicted.facing;
      }
      this.entityCache.set(e.id, e);
      result.push(e);
      seen.add(e.id);
    }

    for (const id of this.entityCache.keys()) if (!seen.has(id)) this.entityCache.delete(id);
    return result;
  }

  private drawMarkers(dt: number): void {
    const g = this.markers.clear();
    if (!this.moveMarker) return;
    this.moveMarker.age += dt;
    const t = this.moveMarker.age / 0.5;
    if (t >= 1) {
      this.moveMarker = null;
      return;
    }
    g.circle(this.moveMarker.pos.x, this.moveMarker.pos.y, 6 + 14 * t).stroke({
      width: 3,
      color: 0x4ade80,
      alpha: 1 - t,
    });
  }

  private updateHud(you: Entity | undefined): void {
    const unit = you && isUnit(you) ? you : null;
    const frac = unit ? Math.max(0, unit.hp / unit.maxHp) : 0;
    this.hpFill.style.width = `${frac * 100}%`;
    this.hpLabel.textContent = unit ? `${Math.ceil(unit.hp)} / ${unit.maxHp}` : '';
    this.endButton.hidden = !this.opts.isHost();
    if (unit && !unit.alive) {
      const secs = this.respawnIn !== null ? Math.ceil(this.respawnIn) : null;
      this.centerText.textContent = 'You died';
      const small = document.createElement('small');
      small.textContent = secs !== null ? `Respawning in ${secs}…` : '';
      this.centerText.append(small);
    } else {
      this.centerText.textContent = '';
    }

    const kb = unit ? Math.hypot(unit.knockbackVel.x, unit.knockbackVel.y) : 0;
    this.debug.set('fps', this.app.ticker.FPS);
    this.debug.set('ping', `${Math.round(this.rtt)} ms`);
    this.debug.set('tick rate', `${this.tickRate} Hz`);
    this.debug.set('server tick', String(this.latest?.tick ?? '-'));
    this.debug.set('snapshots/s', String(this.snapshotTimes.length));
    this.debug.set('snapshot', `${this.conn.lastSnapshotBytes} B`);
    this.debug.set('entities', String(this.latest?.entities.length ?? 0));
    this.debug.set('pending inputs', String(this.predictor.pendingCount));
    this.debug.set('corrections', String(this.predictor.corrections));
    this.debug.set('players', String(this.players.size));
    this.debug.set('player id', this.playerId.slice(0, 8));
    this.debug.set('knockback', kb);
    this.debug.render(performance.now());
  }

  // ---- helpers ------------------------------------------------------------------------------

  private q<T extends HTMLElement = HTMLDivElement>(selector: string): T {
    const el = this.hud.querySelector<T>(selector);
    if (!el) throw new Error(`HUD element ${selector} missing`);
    return el;
  }

  private listen<K extends keyof WindowEventMap>(
    target: Window | HTMLElement,
    type: K,
    handler: (e: WindowEventMap[K]) => void,
  ): void {
    const fn = handler as EventListener;
    target.addEventListener(type, fn);
    this.cleanups.push(() => target.removeEventListener(type, fn));
  }
}
