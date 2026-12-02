import { Container, Graphics, type Application, type Ticker } from 'pixi.js';
import {
  LocalPredictor,
  SnapshotBuffer,
  Teams,
  TickClock,
  add,
  applyTerrainSnapshot,
  distance,
  entityFromSnapshot,
  interpolateEntities,
  isObstacle,
  isUnit,
  lerp,
  normalize,
  parseMap,
  scale,
  statsAt,
  sub,
  CALLOUT_TEXT,
  type AbilityDefinition,
  type AbilitySlotSnapshot,
  type Callout,
  type CastTarget,
  type Command,
  type Entity,
  type EntityId,
  type GameEventSnapshot,
  type ItemDefinition,
  type ItemSlotSnapshot,
  type Obstacle,
  type ObstacleSnapshot,
  type PlayerId,
  type PlayerInfo,
  type ServerMessageOf,
  type SnapshotMessage,
  type TeamDef,
  type Unit,
  type UnitSnapshot,
  type Vec2,
} from '@gandaland/engine';
import {
  AbilityBar,
  Camera,
  DebugOverlay,
  EffectLayer,
  EffectRegistry,
  EntityLayer,
  FloatingTextLayer,
  FogLayer,
  RenderRegistry,
  TerrainRenderer,
  easeOut,
  obstacleRenderer,
  unitRenderer,
  type ClientGameMode,
  type ControlHint,
  type ModeHud,
  type RenderContext,
} from '@gandaland/client-kit';
import type { ServerConnection } from '../net/connection.js';
import {
  abilityKeys,
  itemKeys,
  keyLabel,
  onControlsChanged,
  quickCast,
  setQuickCast,
} from './controls.js';
import { KillAnnouncer } from './kill-announcer.js';
import { edgeIndicator } from './offscreen.js';
import { SoundBoard, type EffectSound } from './sound.js';

const NO_PREVIOUS = new Map<EntityId, Vec2>();

/** An ability slot or an inventory slot. */
interface SlotRef {
  bar: 'ability' | 'item';
  slot: number;
}

/** Something castable: an ability, or an item (whose active part may be missing). */
type Castable = AbilityDefinition | ItemDefinition;

const sameSlot = (a: SlotRef | null, b: SlotRef | null): boolean =>
  !!a && !!b && a.bar === b.bar && a.slot === b.slot;

/** A castable's range at a level (abilities and items both keep it in their stats). */
function rangeAt(def: Castable, level: number): number | undefined {
  return statsAt(def as { levels: readonly { range?: number }[] }, level).range;
}
/** Screen pixels kept free at the top for the mode's top bar. */
const TOP_INSET = 52;
/** The help panel folds itself away after this long. */
const HELP_OPEN_SECONDS = 12;

export interface OnlineGameOptions {
  isHost(): boolean;
  onEndMatch(): void;
  onLeave(): void;
  openControls(): void;
}

/**
 * The in-match view for any mode: sends one input per tick, predicts the local unit,
 * interpolates everything else from server snapshots, and renders with the mode's renderers,
 * effects and HUD. Abilities: press a slot key to aim, left-click to cast (or quick cast).
 */
export class OnlineGame {
  private readonly tickRate: number;
  private readonly tickSeconds: number;
  private readonly predictor: LocalPredictor;
  private readonly buffer = new SnapshotBuffer<SnapshotMessage>();
  private readonly clock: TickClock;
  private teams: Teams;
  private teamDefs: TeamDef[];
  private readonly players = new Map<PlayerId, PlayerInfo>();
  /** Spell and item hotkeys (rebindable in the Controls dialog, even mid-match). */
  private keys = abilityKeys();
  private itemKeys = itemKeys();

  private seq = 0;
  private readonly commands: Command[] = [];
  private accumulator = 0;
  private elapsed = 0;
  private renderOffset: Vec2 = { x: 0, y: 0 };
  private latest: SnapshotMessage | null = null;
  private latestAt = 0;
  private readonly entityCache = new Map<EntityId, Entity>();
  private rtt = 0;
  private snapshotTimes: number[] = [];
  private mouseScreen: Vec2 = { x: 0, y: 0 };
  /** Ability or item slot being aimed (waiting for left-click), if any. */
  private aiming: SlotRef | null = null;
  /** When each slot's last cast was sent (ms, performance.now), by "bar:slot". */
  private readonly castSentAt = new Map<string, number>();

  private readonly worldLayer = new Container();
  private readonly camera = new Camera(this.worldLayer);
  private readonly terrainView: TerrainRenderer;
  private readonly entities: EntityLayer;
  private readonly effects: EffectLayer;
  private readonly fog: FogLayer;
  private readonly floatingText = new FloatingTextLayer();
  /** Lava (hazard) damage per unit, shown in chunks instead of every tick. */
  private readonly hazardDamage = new Map<EntityId, number>();
  private readonly markers = new Graphics();
  /** Screen-space arrows at the screen edge for units thrown out of view. */
  private readonly edgeMarkers = new Graphics();
  private moveMarker: { pos: Vec2; age: number } | null = null;

  private readonly hud: HTMLDivElement;
  private readonly announcer: KillAnnouncer;
  private readonly sounds = new SoundBoard();
  private readonly bottomPanel: HTMLDivElement;
  private readonly hpBar: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpLag: HTMLDivElement;
  private readonly hpLabel: HTMLDivElement;
  private readonly vignette: HTMLDivElement;
  private readonly toggleHelp: () => void;
  private readonly endButton: HTMLButtonElement;
  private readonly abilityBar: AbilityBar;
  /** Only in modes with items. */
  private readonly itemBar: AbilityBar | null;
  private readonly debug: DebugOverlay;
  private readonly modeHud: ModeHud | null;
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
    this.teamDefs = start.teams;
    this.teams = new Teams(start.teams);
    this.setPlayers(start.teams, start.players);

    // --- rendering: generic defaults, then the mode's own components and effects
    const registry = new RenderRegistry('unit')
      .register('unit', unitRenderer)
      .register('obstacle', obstacleRenderer);
    mode.registerRenderers(registry);
    const effectRegistry = new EffectRegistry()
      .register('cast-flash', {
        duration: 0.25,
        draw(g, e, t) {
          g.circle(e.pos.x, e.pos.y, 18 + 22 * easeOut(t)).stroke({
            width: 3,
            color: 0xffffff,
            alpha: 0.7 * (1 - t),
          });
        },
      })
      .register('obstacle-break', {
        // A boulder shattering: chunks flying out and a dust ring.
        duration: 0.6,
        draw(g, e, t) {
          const r = e.radius ?? 30;
          const fade = 1 - t;
          g.circle(e.pos.x, e.pos.y, r * (1 + 1.4 * easeOut(t))).stroke({
            width: 6 * fade + 1,
            color: 0xa8a29e,
            alpha: 0.6 * fade,
          });
          for (let i = 0; i < 9; i++) {
            const a = (i / 9) * Math.PI * 2 + 0.4;
            const d = r * (0.3 + 2 * easeOut(t));
            const size = (r * 0.28 + (i % 3) * 3) * (1 - t * 0.6);
            g.rect(
              e.pos.x + Math.cos(a) * d - size / 2,
              e.pos.y + Math.sin(a) * d - size / 2,
              size,
              size,
            ).fill({
              color: i % 2 ? 0x78716c : 0x57534e,
              alpha: fade,
            });
          }
        },
      })
      .register('unit-death', {
        // A ring and a burst of sparks where a unit died (modes can override the kind).
        duration: 0.7,
        draw(g, e, t) {
          const r = e.radius ?? 20;
          const fade = 1 - t;
          g.circle(e.pos.x, e.pos.y, r * (1 + 2 * easeOut(t))).stroke({
            width: 4 * fade + 1,
            color: 0xffffff,
            alpha: fade,
          });
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * Math.PI * 2 + (e.pos.x % 1);
            const d = r * (0.5 + 2.6 * easeOut(t));
            g.circle(e.pos.x + Math.cos(a) * d, e.pos.y + Math.sin(a) * d, 4 * fade + 1).fill({
              color: 0xfde68a,
              alpha: fade,
            });
          }
        },
      });
    mode.registerEffects?.(effectRegistry);
    this.terrainView = new TerrainRenderer(
      this.predictor.world.terrain,
      map.size.width,
      map.size.height,
    );
    this.entities = new EntityLayer(registry);
    this.effects = new EffectLayer(effectRegistry);
    this.fog = new FogLayer(map.size.width, map.size.height);
    this.worldLayer.addChild(
      this.terrainView.root,
      this.markers,
      this.entities.root,
      this.fog.root,
      this.effects.root,
      this.floatingText.root,
    );
    app.stage.addChild(this.worldLayer, this.edgeMarkers);

    // --- HUD
    this.hud = document.createElement('div');
    this.hud.className = 'game-hud';
    this.hud.innerHTML = `
      <div class="hud-vignette"></div>
      <div class="hud-announce"></div>
      <div class="hud-right">
        <div class="hud-help">
          <div class="help-head"><b class="title"></b>
            <button class="help-toggle" title="Show or hide help (H)">?</button></div>
          <div class="help-body"><div class="sub"></div><div class="lines"></div>
            <label class="quick-cast"><input type="checkbox"> quick cast</label>
            <button class="link controls">Controls…</button></div>
        </div>
      </div>
      <div class="hud-menu"><button class="end">End match</button><button class="leave">Leave</button></div>
      <div class="hud-bottom">
        <div class="hud-hp"><div class="lag"></div><div class="fill"></div><span class="hud-hp-label"></span></div>
        <div class="hud-bars"><div class="hud-abilities"></div><div class="hud-items"></div></div>
      </div>`;
    host.appendChild(this.hud);
    this.q('.title').textContent = `${mode.name}: ${map.name}`;
    this.q('.sub').textContent = `Map by ${map.author}`;
    this.renderHints();
    // Help starts open, folds itself away after a while; H or "?" toggles it.
    const help = this.q('.hud-help');
    const toggleHelp = (open?: boolean): void => {
      help.classList.toggle('collapsed', open === undefined ? undefined : !open);
    };
    this.q<HTMLButtonElement>('.help-toggle').addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      toggleHelp();
    });
    const fold = setTimeout(() => toggleHelp(false), HELP_OPEN_SECONDS * 1000);
    this.cleanups.push(() => clearTimeout(fold));
    this.toggleHelp = () => toggleHelp();
    this.vignette = this.q('.hud-vignette');
    this.bottomPanel = this.q('.hud-bottom');
    this.hpBar = this.q('.hud-hp');
    this.hpLag = this.q('.hud-hp .lag');
    this.announcer = new KillAnnouncer(this.q('.hud-announce'), this.q('.hud-right'));
    this.sounds.preload(Object.keys(CALLOUT_TEXT) as Callout[]);
    const qc = this.q<HTMLInputElement>('.quick-cast input');
    qc.checked = quickCast();
    qc.addEventListener('change', () => {
      qc.blur(); // keep spell keys working
      setQuickCast(qc.checked);
    });
    this.q<HTMLButtonElement>('.controls').addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      opts.openControls();
    });
    this.hpFill = this.q('.hud-hp .fill');
    this.hpLabel = this.q('.hud-hp-label');
    this.endButton = this.q<HTMLButtonElement>('.end');
    this.endButton.addEventListener('click', () => {
      if (window.confirm('End the match for everyone and return to the lobby?')) opts.onEndMatch();
    });
    this.q<HTMLButtonElement>('.leave').addEventListener('click', () => {
      if (window.confirm('Leave the match and the lobby?')) opts.onLeave();
    });
    this.abilityBar = new AbilityBar(
      this.q('.hud-abilities'),
      this.keys.map(keyLabel),
      mode.abilities,
      (slot) => this.activate({ bar: 'ability', slot }),
    );
    this.itemBar =
      mode.items && mode.items.list().length > 0
        ? new AbilityBar(
            this.q('.hud-items'),
            this.itemKeys.map(keyLabel),
            mode.items,
            (slot) => this.activate({ bar: 'item', slot }),
            'ability-bar item-bar',
          )
        : null;
    this.debug = new DebugOverlay(this.hud);
    this.cleanups.push(
      onControlsChanged(() => {
        this.keys = abilityKeys();
        this.itemKeys = itemKeys();
        this.abilityBar.setKeys(this.keys.map(keyLabel));
        this.itemBar?.setKeys(this.itemKeys.map(keyLabel));
        qc.checked = quickCast();
        this.aiming = null;
        this.renderHints();
      }),
    );

    // --- network
    this.cleanups.push(
      conn.on('snapshot', (s) => this.onSnapshot(s)),
      conn.on('match.players', (m) => this.setPlayers(m.teams, m.players)),
      conn.on('pong', (m) => (this.rtt = performance.now() - m.t)),
      conn.on('modeMessage', (m) => {
        if (m.modeId === mode.id) this.modeHud?.onModeMessage?.(m.name, m.payload);
      }),
    );
    const ping = setInterval(() => conn.send({ type: 'ping', t: performance.now() }), 2000);
    this.cleanups.push(() => clearInterval(ping));
    conn.send({ type: 'ping', t: performance.now() });

    // --- input
    this.listen(app.canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(app.canvas, 'pointermove', (e) => {
      this.mouseScreen = { x: e.offsetX, y: e.offsetY };
    });
    this.listen(app.canvas, 'pointerdown', (e) => this.onPointerDown(e));
    this.listen(window, 'keydown', (e) => this.onKey(e));

    // --- mode-specific HUD
    this.modeHud =
      mode.attach?.({
        sendModeMessage: (name, payload) =>
          conn.send({ type: 'modeMessage', modeId: mode.id, name, payload: payload ?? null }),
        hud: this.hud,
        playerId,
        isHost: () => opts.isHost(),
        teams: () => this.teamDefs,
        players: () => [...this.players.values()],
        localUnit: () => this.localUnit(),
        abilities: () => this.latest?.abilities ?? [],
        abilityKeys: () => this.keys.map(keyLabel),
        items: () => this.latest?.items ?? [],
        itemKeys: () => this.itemKeys.map(keyLabel),
      }) ?? null;

    app.ticker.add(this.onTick);
  }

  destroy(): void {
    this.app.ticker.remove(this.onTick);
    for (const fn of this.cleanups) fn();
    this.modeHud?.destroy();
    this.announcer.destroy();
    this.sounds.destroy();
    this.abilityBar.destroy();
    this.itemBar?.destroy();
    this.app.canvas.style.cursor = '';
    this.app.stage.removeChild(this.worldLayer);
    this.worldLayer.destroy({ children: true });
    this.debug.destroy();
    this.hud.remove();
  }

  // ---- input --------------------------------------------------------------------------------

  private mouseWorld(): Vec2 {
    return this.camera.screenToWorld(this.mouseScreen);
  }

  private onPointerDown(e: PointerEvent): void {
    this.mouseScreen = { x: e.offsetX, y: e.offsetY };
    if (this.modeHud?.onPointerDown?.({ button: e.button, world: this.mouseWorld() })) return;
    if (e.button === 0 && this.aiming !== null) {
      // Unit-targeted spells keep aiming if the click missed everyone.
      if (this.castAt(this.aiming)) this.aiming = null;
    } else if (e.button === 2) {
      if (this.aiming !== null) {
        this.aiming = null; // right-click cancels aiming
        return;
      }
      const target = this.mouseWorld();
      this.commands.push({ type: 'move', x: target.x, y: target.y });
      this.moveMarker = { pos: target, age: 0 };
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat || e.target instanceof HTMLInputElement) return;
    const key = e.key.toLowerCase();
    const slot = this.keys.indexOf(key);
    if (slot >= 0) {
      this.activate({ bar: 'ability', slot });
      return;
    }
    const itemSlot = this.itemBar ? this.itemKeys.indexOf(key) : -1;
    if (itemSlot >= 0) {
      this.activate({ bar: 'item', slot: itemSlot });
      return;
    }
    if (key === 'escape') this.aiming = null;
    else if (key === 'h') this.toggleHelp();
    else if (key === 's') {
      this.commands.push({ type: 'stop' });
      this.moveMarker = null;
    }
  }

  /** A slot's state from the latest snapshot. */
  private slotState(ref: SlotRef): AbilitySlotSnapshot | ItemSlotSnapshot | null {
    const list = ref.bar === 'ability' ? this.latest?.abilities : this.latest?.items;
    return list?.[ref.slot] ?? null;
  }

  /** What's in a slot. */
  private castableIn(ref: SlotRef): Castable | undefined {
    const s = this.slotState(ref);
    if (!s) return undefined;
    return ref.bar === 'ability' ? this.mode.abilities?.get(s.id) : this.mode.items?.get(s.id);
  }

  /** Key press (or click on the ability or item bar). */
  private activate(ref: SlotRef): void {
    const def = this.castableIn(ref);
    if (!def || def.targeting === undefined) return; // empty, or a passive item
    if (this.cooldownLeft(ref) > 0) {
      // Not ready: say so, and don't start aiming a spell that can't be cast.
      this.sounds.effect('denied');
      (ref.bar === 'ability' ? this.abilityBar : this.itemBar)?.deny(ref.slot);
      return;
    }
    if (def.targeting === 'self' || quickCast()) {
      // Quick cast on a click-a-player spell with nobody under the cursor: aim instead.
      const cast = this.castAt(ref);
      this.aiming = !cast && def.targeting === 'unit' ? ref : null;
    } else {
      this.aiming = sameSlot(this.aiming, ref) ? null : ref;
    }
  }

  /**
   * Seconds until a slot is ready, by the latest snapshot (as the bars show). Something cast
   * a moment ago counts as not ready until the server's answer can be here (one round trip),
   * so a quick second press doesn't start aiming something that is about to cool down.
   */
  private cooldownLeft(ref: SlotRef): number {
    const now = performance.now();
    const s = this.slotState(ref);
    const left = s ? s.cd - (now - this.latestAt) / 1000 : 0;
    const sentAt = this.castSentAt.get(`${ref.bar}:${ref.slot}`);
    const answerDue = sentAt !== undefined ? sentAt + Math.min(500, this.rtt + 100) : 0;
    return left > 0 ? left : now < answerDue ? (answerDue - now) / 1000 : 0;
  }

  /** Send a cast (or item use) at the cursor. False if there was nothing to cast at. */
  private castAt(ref: SlotRef): boolean {
    const def = this.castableIn(ref);
    if (!def?.targeting) return false;
    const p = this.mouseWorld();
    let target: CastTarget;
    if (def.targeting === 'self') target = { kind: 'self' };
    else if (def.targeting === 'unit') {
      const picked = this.targetUnderCursor(def.targetsObstacles ?? false);
      if (!picked) return false;
      target = { kind: isUnit(picked) ? 'unit' : 'obstacle', id: picked.id };
    } else target = { kind: 'point', x: p.x, y: p.y };
    const type = ref.bar === 'ability' ? 'cast' : 'use';
    this.commands.push({ type, slot: ref.slot, target });
    this.castSentAt.set(`${ref.bar}:${ref.slot}`, performance.now());
    // Immediate local feedback; the actual effect is server-confirmed.
    const me = this.predictor.state;
    if (me?.alive) {
      this.effects.spawn({ kind: 'cast-flash', pos: { ...me.pos } });
      this.sounds.effect('cast');
    }
    return true;
  }

  /** The (other) living unit closest to the cursor, if the cursor is on or right next to it. */
  /**
   * The unit under the cursor (not yourself), or with `obstacles` an obstacle when there's no
   * unit there: players come first, since they're what you usually mean to click.
   */
  private targetUnderCursor(obstacles: boolean): Unit | Obstacle | null {
    const p = this.mouseWorld();
    const you = this.latest?.you ?? null;
    // A bit of slack around the body, a few screen pixels wide at any zoom.
    const slack = 12 / this.camera.zoom;
    let unit: Unit | null = null;
    let obstacle: Obstacle | null = null;
    let unitGap = 0;
    let obstacleGap = 0;
    for (const e of this.entityCache.values()) {
      if (isUnit(e)) {
        if (!e.alive || e.id === you) continue;
        const gap = distance(e.pos, p) - e.radius - slack;
        if (gap <= 0 && (unit === null || gap < unitGap)) [unit, unitGap] = [e, gap];
      } else if (obstacles && isObstacle(e)) {
        const gap = distance(e.pos, p) - e.radius - slack / 2;
        if (gap <= 0 && (obstacle === null || gap < obstacleGap)) {
          [obstacle, obstacleGap] = [e, gap];
        }
      }
    }
    return unit ?? obstacle;
  }

  // ---- network ------------------------------------------------------------------------------

  private setPlayers(teams: TeamDef[], players: PlayerInfo[]): void {
    this.teamDefs = teams;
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
    this.predictor.syncObstacles(
      s.entities.filter((e): e is ObstacleSnapshot => e.kind === 'obstacle'),
    );
    this.buffer.push(s);
    this.clock.onSnapshot(s.tick);
    this.latest = s;
    this.latestAt = now;

    const mine = s.entities.find((e): e is UnitSnapshot => e.kind === 'unit' && e.id === s.you);
    const jump = this.predictor.reconcile(s.ack, mine ?? null);
    if (jump) {
      // Smooth small corrections; snap on big ones (respawn, blink).
      const big = Math.hypot(jump.x, jump.y) > 80;
      this.renderOffset = big
        ? { x: 0, y: 0 }
        : { x: this.renderOffset.x + jump.x, y: this.renderOffset.y + jump.y };
    }

    this.modeHud?.onState?.(s.mode);
    for (const ev of s.events) this.onGameEvent(ev, s);
  }

  private onGameEvent(ev: GameEventSnapshot, s: SnapshotMessage): void {
    if (ev.type === 'effect') {
      this.effects.spawn(ev);
      this.effectSound(ev.kind, ev.pos, ev.radius);
      return;
    }
    if (ev.type === 'damage') {
      this.onDamage(ev, s);
      return;
    }
    if (ev.type !== 'death') return;
    const dead = s.entities.find((e) => e.id === ev.unitId);
    if (dead?.kind === 'unit') {
      this.effects.spawn({ kind: 'unit-death', pos: { x: dead.x, y: dead.y }, radius: dead.r });
      this.effectSound('unit-death', { x: dead.x, y: dead.y });
      this.hazardDamage.delete(dead.id);
      if (dead.id === s.you) this.camera.shake(14);
    }
    this.announceKill(ev, s);
  }

  /** "Alice killed Bob using 🔥 Fireball", "… by knockback into lava!", and the kill feed. */
  private announceKill(
    ev: Extract<GameEventSnapshot, { type: 'death' }>,
    s: SnapshotMessage,
  ): void {
    // Units in the fog aren't in the snapshot: the event names the players involved.
    const who = (
      id: EntityId | null,
      playerId: PlayerId | null | undefined,
    ): { name: string; color: string } | null => {
      const e = s.entities.find((x) => x.id === id);
      const unit = e?.kind === 'unit' ? e : null;
      const player = this.players.get(playerId ?? unit?.player ?? '');
      if (!unit && !player) return null;
      const teamId = player?.teamId ?? unit?.team;
      const team = teamId ? this.teams.get(teamId) : undefined;
      const color = player?.color ?? team?.color ?? 0xd6d3d1;
      return { name: player?.name ?? 'Dummy', color: `#${color.toString(16).padStart(6, '0')}` };
    };
    const victim = who(ev.unitId, ev.victimPlayerId);
    if (!victim) return;
    const killer = ev.killerId !== null ? who(ev.killerId, ev.killerPlayerId) : null;
    // The spell: what finished them, or (for a hazard death) what the killer last hit them with.
    const spellCause = ev.cause.startsWith('ability:') ? ev.cause : ev.killerCause;
    const spellDef = spellCause?.startsWith('ability:')
      ? this.mode.abilities?.get(spellCause.slice('ability:'.length))
      : undefined;
    const hazardId = ev.cause.startsWith('hazard:') ? ev.cause.slice('hazard:'.length) : null;
    const hazard = hazardId
      ? (this.predictor.world.terrain.types.get(hazardId)?.name ?? hazardId).toLowerCase()
      : null;
    // Server time (match clock): the client frame clock stalls while the tab is in the background.
    const at = s.tick * this.tickSeconds;
    // First blood, multi-kills and streaks are tracked by the server for the whole match.
    const callouts = ev.callouts;
    this.announcer.announce(
      {
        victim,
        killer,
        spell: spellDef ? { name: spellDef.name, icon: spellDef.icon } : null,
        hazard,
        involvesMe: ev.unitId === s.you || (ev.killerId !== null && ev.killerId === s.you),
      },
      callouts.map((c) => CALLOUT_TEXT[c]),
      at,
    );
    this.sounds.announce(callouts);
  }

  /** A sound for an effect event, quieter the farther it is from your wizard. */
  private effectSound(kind: string, pos: Vec2, radius = 0): void {
    const sound: EffectSound | null =
      kind === 'meteor' || kind === 'headshot' || kind === 'dynamite'
        ? 'big-boom'
        : kind === 'shockwave'
          ? radius > 150
            ? 'big-boom'
            : 'boom'
          : kind === 'explosion' ||
              kind === 'impact' ||
              kind === 'orb-burst' ||
              kind === 'hook-catch'
            ? 'boom'
            : kind === 'lightning' || kind === 'thunder'
              ? 'zap'
              : kind === 'blink' ||
                  kind === 'swap' ||
                  kind === 'vanish' ||
                  kind === 'rune-taken' ||
                  kind === 'grapple'
                ? 'whoosh'
                : kind === 'obstacle-break' || kind === 'hook-clang'
                  ? 'crumble'
                  : kind === 'unit-death'
                    ? 'death'
                    : null;
    if (!sound) return;
    const me = this.predictor.state;
    const d = me ? distance(me.pos, pos) : 0;
    this.sounds.effect(sound, Math.max(0.25, 1 - d / 1400));
  }

  /** Damage numbers: red when you're hit, yellow for your hits; lava shown in 5-point chunks. */
  private onDamage(ev: Extract<GameEventSnapshot, { type: 'damage' }>, s: SnapshotMessage): void {
    const target = s.entities.find((e) => e.id === ev.targetId);
    if (target?.kind !== 'unit') return;
    const pos = { x: target.x, y: target.y - target.r };
    const mine = target.id === s.you;
    if (ev.cause.startsWith('hazard:')) {
      const total = (this.hazardDamage.get(target.id) ?? 0) + ev.amount;
      if (total < 5) {
        this.hazardDamage.set(target.id, total);
        return;
      }
      this.hazardDamage.set(target.id, total - 5);
      this.floatingText.spawn(pos, '5', { color: 0xfb923c, size: 18, life: 0.7 });
      return;
    }
    const amount = Math.round(ev.amount);
    if (amount <= 0) return;
    const fromMe = ev.sourceId !== null && ev.sourceId === s.you;
    const color = mine ? 0xf87171 : fromMe ? 0xfde047 : 0xe7e5e4;
    this.floatingText.spawn(pos, String(amount), { color, size: 22 + Math.min(14, amount) });
    if (mine) {
      this.camera.shake(3 + Math.min(9, amount * 0.6));
      this.sounds.effect('hurt');
    }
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
    // Keep the map clear of the top bar and the bottom HUD panel.
    this.camera.fit(size.width, size.height, width, height, 0.97, {
      top: TOP_INSET,
      bottom: this.bottomPanel.offsetHeight + 10,
      left: 8,
      right: 8,
    });
    this.camera.apply(width, height, dt);

    const me = this.localUnit();
    const ctx: RenderContext = {
      time: this.elapsed,
      dt,
      viewerTeamId: me?.teamId ?? null,
      teams: this.teams,
      localUnitId: this.latest?.you ?? null,
      unitLabel: (u) => (u.playerId ? (this.players.get(u.playerId)?.name ?? null) : null),
    };
    this.terrainView.update(this.elapsed);
    this.entities.sync(visible, NO_PREVIOUS, 1, ctx);
    this.fog.update(this.latest?.vision);
    this.effects.update(dt, ctx);
    this.floatingText.update(dt);
    this.drawMarkers(dt, me);
    this.drawEdgeIndicators(visible, width, height);
    this.updateHud(me);
    this.modeHud?.onFrame?.(dt);
  }

  private localUnit(): Unit | null {
    const you = this.latest?.you ?? null;
    const e = you !== null ? this.entityCache.get(you) : undefined;
    return e && isUnit(e) ? e : null;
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

  private drawMarkers(dt: number, me: Unit | null): void {
    const g = this.markers.clear();

    // Aim indicator: range circle + line to the (range-clamped) cursor.
    const aimed = this.aiming !== null ? this.castableIn(this.aiming) : undefined;
    const slot = this.aiming !== null ? this.slotState(this.aiming) : null;
    if (aimed && slot && me?.alive && aimed.targeting === 'unit') {
      // Click-a-player spells: range circle, and a ring on whoever (or whatever) you'd hit.
      const range = rangeAt(aimed, slot.level);
      if (range !== undefined) {
        g.circle(me.pos.x, me.pos.y, range).stroke({ width: 2, color: aimed.color, alpha: 0.35 });
      }
      const target = this.targetUnderCursor(aimed.targetsObstacles ?? false);
      if (target) {
        const inRange =
          range === undefined || distance(target.pos, me.pos) <= range + target.radius;
        const color = inRange ? aimed.color : 0x78716c;
        g.moveTo(me.pos.x, me.pos.y)
          .lineTo(target.pos.x, target.pos.y)
          .stroke({
            width: 3,
            color,
            alpha: inRange ? 0.6 : 0.3,
          });
        g.circle(target.pos.x, target.pos.y, target.radius + 9).stroke({ width: 3, color });
      }
    } else if (aimed && slot && me?.alive) {
      const range = rangeAt(aimed, slot.level);
      const mouse = this.mouseWorld();
      let tip = mouse;
      if (range !== undefined) {
        g.circle(me.pos.x, me.pos.y, range).stroke({ width: 2, color: aimed.color, alpha: 0.35 });
        if (distance(mouse, me.pos) > range || aimed.targeting === 'direction') {
          tip = add(me.pos, scale(normalize(sub(mouse, me.pos)), range));
        }
      }
      g.moveTo(me.pos.x, me.pos.y).lineTo(tip.x, tip.y).stroke({
        width: 3,
        color: aimed.color,
        alpha: 0.6,
      });
      g.circle(tip.x, tip.y, 10).stroke({ width: 2, color: aimed.color, alpha: 0.9 });
    } else if (aimed && !me?.alive) {
      this.aiming = null;
    }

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

  /**
   * For every unit out of view (thrown off the screen into the lava): a disc in its color at
   * the nearest screen edge, with an arrow pointing to where it is. Yours has a yellow ring.
   */
  private drawEdgeIndicators(visible: readonly Entity[], width: number, height: number): void {
    const g = this.edgeMarkers.clear();
    const screen = { left: 0, top: 0, right: width, bottom: height };
    // Keep the indicators clear of the top bar and the bottom HUD panel.
    const area = { ...screen, top: TOP_INSET, bottom: height - this.bottomPanel.offsetHeight - 10 };
    const you = this.latest?.you ?? null;
    for (const e of visible) {
      if (!isUnit(e) || !e.alive) continue;
      const at = edgeIndicator(
        this.camera.worldToScreen(e.pos),
        screen,
        area,
        e.radius * this.camera.zoom,
        34,
      );
      if (!at) continue;
      const color = (e.teamId ? this.teams.get(e.teamId)?.color : undefined) ?? 0xd6d3d1;
      const dir = { x: Math.cos(at.angle), y: Math.sin(at.angle) };
      const side = { x: -dir.y, y: dir.x };
      const { x, y } = at.pos;
      // The arrow, then the disc on top of its base.
      const tip = { x: x + dir.x * 34, y: y + dir.y * 34 };
      const base = { x: x + dir.x * 22, y: y + dir.y * 22 };
      g.poly([
        tip.x,
        tip.y,
        base.x + side.x * 8,
        base.y + side.y * 8,
        base.x - side.x * 8,
        base.y - side.y * 8,
      ]).fill(color);
      g.circle(x, y, 19).fill({ color: 0x0c0a09, alpha: 0.8 }).stroke({ width: 3, color });
      g.circle(x, y, 8).fill(color);
      if (e.id === you) {
        const pulse = 0.6 + 0.4 * Math.sin(this.elapsed * 6);
        g.circle(x, y, 25).stroke({ width: 3, color: 0xfde047, alpha: pulse });
      }
    }
  }

  private updateHud(unit: Unit | null): void {
    const alive = unit?.alive ?? false;
    const frac = unit && alive ? Math.max(0, unit.hp / unit.maxHp) : 0;
    const width = `${frac * 100}%`;
    if (this.hpFill.style.width !== width) {
      this.hpFill.style.width = width;
      this.hpLag.style.width = width; // trails behind (CSS transition) to show what was lost
    }
    this.hpBar.dataset.level = frac > 0.5 ? 'high' : frac > 0.25 ? 'mid' : 'low';
    this.hpLabel.textContent = !unit
      ? ''
      : alive
        ? `${Math.ceil(unit.hp)} / ${unit.maxHp}`
        : 'Down';
    // Red screen edges when low on health.
    this.vignette.style.opacity = alive && frac < 0.35 ? String(1 - frac / 0.35) : '0';
    this.endButton.hidden = !this.opts.isHost();
    const age = (performance.now() - this.latestAt) / 1000;
    const aimingIn = (bar: SlotRef['bar']): number | null =>
      this.aiming?.bar === bar ? this.aiming.slot : null;
    this.abilityBar.update(this.latest?.abilities ?? [], age, aimingIn('ability'));
    this.itemBar?.update(this.latest?.items ?? [], age, aimingIn('item'));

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

  private renderHints(): void {
    const keys = this.keys.map(keyLabel);
    const hints: ControlHint[] = [
      { keys: ['Right-click'], text: 'move' },
      { keys: [keys.join(' ')], text: 'aim spell, then left-click' },
      ...(this.itemBar
        ? [{ keys: [this.itemKeys.map(keyLabel).join(' ')], text: 'use item' }]
        : []),
      { keys: ['Esc'], text: 'cancel aim' },
      { keys: ['S'], text: 'stop' },
      { keys: ['H'], text: 'hide this help' },
      ...(this.mode.controlHints ?? []),
      { keys: ['F3'], text: 'network stats' },
    ];
    const lines = this.q('.lines');
    lines.replaceChildren();
    for (const hint of hints) {
      const row = document.createElement('div');
      for (const key of hint.keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        row.append(kbd, ' ');
      }
      row.append(hint.text);
      lines.append(row);
    }
  }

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
