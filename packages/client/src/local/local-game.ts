import { Container, Graphics, type Application, type Ticker } from 'pixi.js';
import {
  Teams,
  computeSpawnPoints,
  distance,
  fromAngle,
  normalize,
  scale,
  sub,
  type EntityId,
  type MapDefinition,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import {
  Camera,
  DebugOverlay,
  EntityLayer,
  RenderRegistry,
  TerrainRenderer,
  obstacleRenderer,
  unitRenderer,
  type RenderContext,
} from '@gandaland/client-kit';
import { createArenaWorld, shrinkPlatform, spawnWizard } from '@gandaland/mode-lava-arena';

const TICK_RATE = 30;
const TICK = 1 / TICK_RATE;
const DUMMY_COUNT = 3;
const DUMMY_RESPAWN_SECONDS = 2;

/**
 * Milestone-1 playground: the shared engine running in the browser with one wizard and a few
 * target dummies. The K (shove) and P (shrink) keys are debug stand-ins for real spells and
 * round rules, which arrive in milestone 4.
 */
export class LocalGame {
  private readonly world: World;
  private readonly player: Unit;
  private readonly dummies: Unit[] = [];
  private readonly deadSince = new Map<EntityId, number>();
  private readonly previous = new Map<EntityId, Vec2>();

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
  private readonly debug: DebugOverlay;

  private accumulator = 0;
  private elapsed = 0;
  private readonly removeListeners: (() => void)[] = [];
  private readonly onTick = (ticker: Ticker): void => this.frame(ticker.deltaMS / 1000);

  constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    map: MapDefinition,
  ) {
    const teams = new Teams([
      { id: 'you', name: 'You', color: 0x60a5fa },
      { id: 'dummies', name: 'Dummies', color: 0xf87171 },
    ]);
    this.world = createArenaWorld(map, undefined, teams);

    const spawns = computeSpawnPoints(map.spawns, [1, ...Array<number>(DUMMY_COUNT).fill(1)]);
    this.player = spawnWizard(this.world, {
      pos: spawns[0]![0]!,
      teamId: 'you',
      playerId: 'local',
    });
    for (let i = 0; i < DUMMY_COUNT; i++) {
      this.dummies.push(spawnWizard(this.world, { pos: spawns[i + 1]![0]!, teamId: 'dummies' }));
    }

    // --- rendering
    const registry = new RenderRegistry('unit')
      .register('unit', unitRenderer)
      .register('wizard', unitRenderer)
      .register('obstacle', obstacleRenderer);
    this.terrainView = new TerrainRenderer(this.world.terrain, map.size.width, map.size.height);
    this.entities = new EntityLayer(registry);
    this.worldLayer.addChild(this.terrainView.root, this.markers, this.entities.root);
    app.stage.addChild(this.worldLayer);

    // --- HUD
    this.hud = document.createElement('div');
    this.hud.innerHTML = `
      <div class="hud-help">
        <b>${escapeHtml(map.name)}</b> <span style="opacity:.6">by ${escapeHtml(map.author)}</span><br>
        <kbd>Right-click</kbd> move &nbsp; <kbd>S</kbd> stop<br>
        <kbd>K</kbd> debug shove &nbsp; <kbd>P</kbd> debug shrink<br>
        <kbd>M</kbd> next map &nbsp; <kbd>F3</kbd> debug
      </div>
      <div class="hud-center"></div>
      <div class="hud-bottom"><div class="hud-hp"><div></div></div><div class="hud-hp-label"></div></div>`;
    host.appendChild(this.hud);
    this.hpFill = this.hud.querySelector('.hud-hp > div') as HTMLDivElement;
    this.hpLabel = this.hud.querySelector('.hud-hp-label') as HTMLDivElement;
    this.centerText = this.hud.querySelector('.hud-center') as HTMLDivElement;
    this.debug = new DebugOverlay(this.hud);

    // --- input
    this.listen(app.canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(app.canvas, 'pointerdown', (e) => {
      if (e.button !== 2) return;
      const target = this.camera.screenToWorld({ x: e.offsetX, y: e.offsetY });
      this.world.commandMove(this.player, target);
      this.moveMarker = { pos: target, age: 0 };
    });
    this.listen(window, 'keydown', (e) => this.onKey(e));

    app.ticker.add(this.onTick);
  }

  destroy(): void {
    this.app.ticker.remove(this.onTick);
    for (const off of this.removeListeners) off();
    this.app.stage.removeChild(this.worldLayer);
    this.worldLayer.destroy({ children: true });
    this.debug.destroy();
    this.hud.remove();
  }

  private listen<K extends keyof WindowEventMap>(
    target: Window | HTMLElement,
    type: K,
    handler: (e: WindowEventMap[K]) => void,
  ): void {
    const fn = handler as EventListener;
    target.addEventListener(type, fn);
    this.removeListeners.push(() => target.removeEventListener(type, fn));
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    switch (e.key.toLowerCase()) {
      case 's':
        this.world.commandStop(this.player);
        this.moveMarker = null;
        break;
      case 'k':
        this.debugShove();
        break;
      case 'p':
        shrinkPlatform(this.world);
        break;
      case 'enter':
        if (!this.player.alive) this.respawn(this.player);
        break;
    }
  }

  /** Debug stand-in for Shockwave: push nearby units away and nick them. */
  private debugShove(): void {
    if (!this.player.alive) return;
    const radius = 220;
    for (const unit of this.world.units()) {
      if (unit === this.player || !unit.alive) continue;
      const d = distance(unit.pos, this.player.pos);
      if (d > radius) continue;
      const dir = d > 1 ? normalize(sub(unit.pos, this.player.pos)) : fromAngle(Math.random() * 7);
      const strength = 900 * (1 - (d / radius) * 0.5);
      this.world.applyKnockback(unit, scale(dir, strength), {
        source: this.player,
        cause: 'debug',
      });
      this.world.dealDamage(unit, 8, { source: this.player, cause: 'debug' });
    }
  }

  private respawn(unit: Unit): void {
    const region = this.world.terrain.region('platform');
    const center = region?.shape.type === 'circle' ? region.shape.center : { x: 0, y: 0 };
    const r = region?.shape.type === 'circle' ? region.shape.radius * 0.6 : 0;
    this.world.revive(unit, {
      x: center.x + this.world.rng.range(-r, r) * 0.7,
      y: center.y + this.world.rng.range(-r, r) * 0.7,
    });
    this.deadSince.delete(unit.id);
  }

  private frame(dt: number): void {
    this.elapsed += dt;
    this.accumulator += Math.min(dt, 0.25);
    while (this.accumulator >= TICK) {
      for (const u of this.world.units()) this.previous.set(u.id, { ...u.pos });
      this.world.step(TICK);
      this.accumulator -= TICK;
      this.respawnDummies();
    }
    const alpha = this.accumulator / TICK;

    const { width, height } = this.app.screen;
    this.camera.fit(this.world.map.size.width, this.world.map.size.height, width, height);
    this.camera.apply(width, height);

    const ctx: RenderContext = {
      time: this.elapsed,
      dt,
      viewerTeamId: this.player.teamId,
      teams: this.world.teams,
    };
    this.terrainView.update(this.elapsed);
    this.entities.sync(this.world.entities.values(), this.previous, alpha, ctx);
    this.drawMarkers(dt);
    this.updateHud();
  }

  private respawnDummies(): void {
    for (const d of this.dummies) {
      if (d.alive) continue;
      const since = this.deadSince.get(d.id) ?? this.world.time;
      this.deadSince.set(d.id, since);
      if (this.world.time - since >= DUMMY_RESPAWN_SECONDS) this.respawn(d);
    }
  }

  private drawMarkers(dt: number): void {
    const g = this.markers.clear();
    if (!this.moveMarker) return;
    this.moveMarker.age += dt;
    const t = this.moveMarker.age / 0.5;
    if (t >= 1 || !this.player.moveTarget) {
      this.moveMarker = null;
      return;
    }
    g.circle(this.moveMarker.pos.x, this.moveMarker.pos.y, 6 + 14 * t).stroke({
      width: 3,
      color: 0x4ade80,
      alpha: 1 - t,
    });
  }

  private updateHud(): void {
    const p = this.player;
    const frac = Math.max(0, p.hp / p.maxHp);
    this.hpFill.style.width = `${frac * 100}%`;
    this.hpLabel.textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    this.centerText.innerHTML = p.alive
      ? ''
      : 'You were consumed by the lava<small>Press Enter to respawn</small>';

    const terrain = this.world.terrain.sample(p.pos);
    this.debug.set('fps', this.app.ticker.FPS);
    this.debug.set('sim rate', `${TICK_RATE} Hz`);
    this.debug.set('tick', String(this.world.tick));
    this.debug.set('entities', String(this.world.entities.size));
    this.debug.set('terrain', terrain.id);
    this.debug.set('knockback', Math.hypot(p.knockbackVel.x, p.knockbackVel.y));
    this.debug.render(performance.now());
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
