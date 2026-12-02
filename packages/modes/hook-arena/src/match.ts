import {
  PhaseMachine,
  Teams,
  facingCenter,
  playerSpawnPoints,
  spawnPlayerUnits,
  type DeathEvent,
  type MatchContext,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type PlayerInfo,
  type TeamDef,
  type TeamId,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import {
  HOOK_ARENA_CONFIG,
  HOOK_TRACKS,
  trackValue,
  type HookArenaConfig,
  type HookTrack,
} from './config.js';
import { configForSettings, type HookArenaSettings } from './definition.js';
import { HOOK_ID } from './hook.js';
import { HOOK_ITEMS } from './items/index.js';
import { getHookMap } from './maps.js';
import { HOOK_MOD } from './mods.js';
import { River } from './river.js';
import { setRules } from './rules.js';
import { RUNE_GOLD, RuneRiver } from './runes.js';
import {
  SHOP_MESSAGES,
  itemPurchase,
  parseShopItem,
  parseShopSell,
  parseShopUpgrade,
  sellPrice,
  upgradeOffer,
  type ShopItemPayload,
} from './shop.js';
import type {
  HookModeState,
  HookNotice,
  HookPhase,
  HookPlayerStats,
  HookWalletState,
} from './state.js';
import { bruteOptions, createHookWorld } from './world.js';

interface Wallet {
  /** Fractional: passive income trickles in every tick. */
  gold: number;
  upgrades: Record<HookTrack, number>;
}

/** One step of a bot's shopping plan: a hook track or an item, up to a level. */
type BotStep = { track: HookTrack; level: number } | { item: string; level: number };

/** What bots buy, in order (they save up for the next step). */
const BOT_PLAN: readonly BotStep[] = [
  { track: 'speed', level: 2 },
  { track: 'damage', level: 2 },
  { item: 'ricochet-gear', level: 1 },
  { track: 'range', level: 2 },
  { track: 'speed', level: 3 },
  { item: 'leech-barbs', level: 1 },
  { track: 'damage', level: 3 },
  { track: 'size', level: 2 },
  { item: 'momentum-boots', level: 1 },
  { track: 'range', level: 3 },
  { item: 'rending-barbs', level: 1 },
  { track: 'speed', level: 4 },
  { track: 'damage', level: 4 },
  { item: 'ricochet-gear', level: 3 },
  { track: 'size', level: 3 },
  { track: 'range', level: 4 },
  { item: 'leech-barbs', level: 3 },
  { track: 'speed', level: 5 },
  { track: 'damage', level: 5 },
  { track: 'range', level: 5 },
  { track: 'size', level: 5 },
];

/** Seconds a notice (headshot, rune) stays in the state. */
const NOTICE_SECONDS = 6;
const BOT_SHOP_EVERY = 1;

type SharedState = Omit<HookModeState, 'you'>;
/** A notice before it's numbered. */
type NoticeBody = HookNotice extends infer N ? (N extends unknown ? Omit<N, 'seq'> : never) : never;

/**
 * Hook Arena: two teams on opposite banks of a river nobody can cross on foot. Brutes throw
 * hooks across it, drag enemies over and hit them, and respawn a few seconds after dying. The
 * first team to `killsToWin` kills wins.
 *
 * Gold trickles in all match long, with more for kills, assists, headshots, catches and gold
 * runes. The shop is always open: hook upgrades (speed, size, range, damage) and items.
 *
 * Flow: countdown → play → matchEnd → over.
 */
export class HookArenaMatch implements MatchController {
  readonly world: World;
  private readonly config: HookArenaConfig;
  private readonly roster: PlayerInfo[];
  private readonly teamDefs: TeamDef[];
  private readonly units: Map<PlayerId, Unit>;
  private readonly spawns: Map<PlayerId, Vec2>;
  readonly river: River;
  readonly runes: RuneRiver;
  /** Each team's bank (0: west, 1: east). */
  private readonly sides = new Map<TeamId, number>();
  private readonly phases: PhaseMachine<HookPhase>;

  private readonly kills = new Map<TeamId, number>();
  private readonly stats = new Map<PlayerId, HookPlayerStats>();
  private readonly wallets = new Map<PlayerId, Wallet>();
  /** World time at which each dead player comes back. */
  private readonly respawnAt = new Map<PlayerId, number>();
  private runeTimer: number;
  private botShopTimer = 0;
  private notices: (HookNotice & { at: number })[] = [];
  private noticeSeq = 0;
  private cachedState: { tick: number; state: SharedState } | null = null;

  constructor(
    ctx: MatchContext,
    settings: HookArenaSettings,
    baseConfig: HookArenaConfig = HOOK_ARENA_CONFIG,
  ) {
    const config = configForSettings(settings, baseConfig);
    this.config = config;
    const map = getHookMap(settings.map);
    this.world = createHookWorld(map, {
      config,
      teams: new Teams(ctx.teams, ctx.friendlyFire),
      seed: ctx.seed,
      fogOfWar: settings.fogOfWar,
    });
    this.river = new River(map, config.river.regionId);
    this.runes = new RuneRiver(this.world, this.river.lane(), config);
    this.runeTimer = config.runes.firstAfterSeconds;
    this.roster = [...ctx.players];
    this.teamDefs = [...ctx.teams];
    this.spawns = playerSpawnPoints(this.world, ctx);
    this.units = spawnPlayerUnits(this.world, ctx, () => bruteOptions(config), this.spawns);
    for (const unit of this.units.values()) this.world.abilities.grant(unit, 0, HOOK_ID);
    for (const t of ctx.teams) this.kills.set(t.id, 0);
    for (const p of ctx.players) {
      this.stats.set(p.id, {
        id: p.id,
        kills: 0,
        deaths: 0,
        assists: 0,
        headshots: 0,
        hooks: 0,
        hits: 0,
        runes: 0,
      });
      const upgrades = Object.fromEntries(HOOK_TRACKS.map((t) => [t, 1])) as Record<
        HookTrack,
        number
      >;
      this.wallets.set(p.id, { gold: config.economy.startingGold, upgrades });
    }
    this.assignSides();

    setRules(this.world, {
      collectRune: (collector, rune) => this.collectRune(collector, rune),
      onHookHit: (owner) => this.onHookHit(owner),
      onHeadshot: (killer, victim) => this.onHeadshot(killer, victim),
      onHookThrown: (owner) => {
        const s = owner.playerId ? this.stats.get(owner.playerId) : undefined;
        if (s) s.hooks++;
      },
      sideOf: (p) => this.river.sideOf(p),
      teamSide: (teamId) => (teamId !== null ? (this.sides.get(teamId) ?? null) : null),
    });
    this.world.events.on('death', (e) => this.onDeath(e));

    const m = config.match;
    this.phases = new PhaseMachine<HookPhase>(
      {
        countdown: {
          duration: m.countdownSeconds,
          onEnter: () => this.setFrozen(true),
          onExit: () => this.setFrozen(false),
          next: () => 'play',
        },
        play: { onTick: (dt) => this.tickPlay(dt) },
        matchEnd: {
          duration: m.matchEndSeconds,
          onEnter: () => {
            this.setFrozen(true);
            this.world.clearTransient();
            this.runes.clear();
          },
          next: () => 'over',
        },
        over: {},
      },
      'countdown',
    );
    this.phases.start();
  }

  // ---- MatchController ---------------------------------------------------------------------

  players(): PlayerInfo[] {
    return [...this.roster];
  }

  onPlayerLeave(playerId: PlayerId): void {
    const i = this.roster.findIndex((p) => p.id === playerId);
    if (i >= 0) this.roster.splice(i, 1);
    this.respawnAt.delete(playerId);
    const unit = this.units.get(playerId);
    if (!unit) return;
    this.world.remove(unit.id);
    this.units.delete(playerId);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void {
    if (!this.shopOpen()) return;
    if (name === SHOP_MESSAGES.upgrade) {
      const msg = parseShopUpgrade(payload);
      if (msg) this.upgrade(playerId, msg.track, msg.toLevel);
    } else if (name === SHOP_MESSAGES.item) {
      const msg = parseShopItem(payload);
      if (msg) this.buyItem(playerId, msg);
    } else if (name === SHOP_MESSAGES.sell) {
      const msg = parseShopSell(payload);
      if (msg) this.sell(playerId, msg.slot);
    }
  }

  tick(dt: number): void {
    this.world.step(dt);
    const phase = this.phases.current;
    // Fewer than two teams left in the match (others left): wrap up.
    if (this.activeTeams().length < 2 && phase !== 'matchEnd' && phase !== 'over') {
      this.phases.go('matchEnd');
    }
    this.phases.tick(dt);
  }

  serializeForPlayer(playerId: PlayerId): HookModeState {
    return { ...this.sharedState(), you: this.walletState(playerId) };
  }

  result(): MatchResult | null {
    if (this.roster.length === 0) return { reason: 'abandoned', winnerTeamIds: [] };
    if (this.phases.current !== 'over') return null;
    const standings = this.teamDefs
      .map((t) => ({
        teamId: t.id,
        name: t.name,
        color: t.color,
        points: this.kills.get(t.id) ?? 0,
      }))
      .sort((a, b) => b.points - a.points);
    const best = standings[0]?.points ?? 0;
    return {
      reason: 'finished',
      winnerTeamIds: standings.filter((s) => s.points === best).map((s) => s.teamId),
      standings,
      summary: { stats: [...this.stats.values()] },
    };
  }

  // ---- for bots and tests ---------------------------------------------------------------------

  get phase(): HookPhase {
    return this.phases.current;
  }

  /** A team's bank of the river (0: west, 1: east). */
  sideOfTeam(teamId: TeamId | null): number | null {
    return teamId !== null ? (this.sides.get(teamId) ?? null) : null;
  }

  gold(playerId: PlayerId): number {
    return Math.floor(this.wallets.get(playerId)?.gold ?? 0);
  }

  // ---- state ---------------------------------------------------------------------------------

  private sharedState(): SharedState {
    if (this.cachedState?.tick === this.world.tick) return this.cachedState.state;
    const state: SharedState = {
      phase: this.phases.current,
      timeLeft: this.phases.timeLeft,
      killsToWin: this.config.match.killsToWin,
      scores: this.teamDefs.map((t) => ({ teamId: t.id, kills: this.kills.get(t.id) ?? 0 })),
      stats: [...this.stats.values()].map((s) => ({ ...s })),
      nextRuneIn: this.phases.current === 'play' ? Math.max(0, this.runeTimer) : null,
      notices: this.notices.map(({ at: _at, ...n }) => n),
      maxItems: this.config.economy.maxItems,
    };
    this.cachedState = { tick: this.world.tick, state };
    return state;
  }

  private walletState(playerId: PlayerId): HookWalletState | null {
    const w = this.wallets.get(playerId);
    if (!w) return null;
    const at = this.respawnAt.get(playerId);
    return {
      gold: Math.floor(w.gold),
      upgrades: { ...w.upgrades },
      respawnIn: at !== undefined ? Math.max(0, at - this.world.time) : null,
    };
  }

  private notify(notice: NoticeBody): void {
    this.notices.push({ ...notice, seq: ++this.noticeSeq, at: this.world.time });
  }

  // ---- play ----------------------------------------------------------------------------------

  private tickPlay(dt: number): void {
    const e = this.config.economy;
    for (const p of this.roster) {
      const w = this.wallets.get(p.id);
      if (w) w.gold += e.goldPerSecond * dt;
    }
    for (const unit of this.units.values()) {
      if (unit.alive) this.world.heal(unit, this.config.brute.regen * dt);
    }
    for (const [playerId, at] of [...this.respawnAt]) {
      if (this.world.time >= at) this.respawn(playerId);
    }
    this.runeTimer -= dt;
    if (this.runeTimer <= 0) {
      this.runeTimer += this.config.runes.everySeconds;
      this.runes.spawn();
    }
    this.runes.tick();
    this.notices = this.notices.filter((n) => this.world.time - n.at < NOTICE_SECONDS);
    this.botShopTimer -= dt;
    if (this.botShopTimer <= 0) {
      this.botShopTimer = BOT_SHOP_EVERY;
      for (const p of this.roster) if (p.bot) this.botShop(p.id);
    }
    if ([...this.kills.values()].some((k) => k >= this.config.match.killsToWin)) {
      this.phases.go('matchEnd');
    }
  }

  private respawn(playerId: PlayerId): void {
    this.respawnAt.delete(playerId);
    const unit = this.units.get(playerId);
    const pos = this.spawns.get(playerId);
    if (!unit || !pos || unit.alive) return;
    this.world.revive(unit, pos);
    unit.facing = facingCenter(this.world, pos);
  }

  private onDeath(e: DeathEvent): void {
    const victim = this.world.getUnit(e.unitId);
    if (!victim?.playerId || !this.units.has(victim.playerId)) return;
    const vs = this.stats.get(victim.playerId);
    if (vs) vs.deaths++;
    this.respawnAt.set(victim.playerId, this.world.time + this.config.match.respawnSeconds);
    if (this.phases.current !== 'play') return;
    const econ = this.config.economy;
    const killer = e.killerId !== null ? this.world.getUnit(e.killerId) : undefined;
    if (killer?.playerId && this.world.isEnemy(killer, victim)) {
      const ks = this.stats.get(killer.playerId);
      if (ks) ks.kills++;
      if (killer.teamId) this.kills.set(killer.teamId, (this.kills.get(killer.teamId) ?? 0) + 1);
      this.pay(killer.playerId, econ.kill);
    }
    for (const id of e.assistIds) {
      const helper = this.world.getUnit(id);
      if (!helper?.playerId || !this.world.isEnemy(helper, victim)) continue;
      const hs = this.stats.get(helper.playerId);
      if (hs) hs.assists++;
      this.pay(helper.playerId, econ.assist);
    }
  }

  private onHookHit(owner: Unit): void {
    if (!owner.playerId) return;
    const s = this.stats.get(owner.playerId);
    if (s) s.hits++;
    this.pay(owner.playerId, this.config.economy.hookHit);
  }

  private onHeadshot(killer: Unit, victim: Unit): void {
    if (!killer.playerId || !victim.playerId) return;
    const s = this.stats.get(killer.playerId);
    if (s) s.headshots++;
    this.pay(killer.playerId, this.config.economy.headshot);
    this.notify({ kind: 'headshot', killerId: killer.playerId, victimId: victim.playerId });
  }

  private collectRune(collector: Unit, rune: Unit): void {
    const type = this.runes.collect(collector, rune);
    if (!type || !collector.playerId) return;
    const s = this.stats.get(collector.playerId);
    if (s) s.runes++;
    if (type === 'gold') this.pay(collector.playerId, RUNE_GOLD);
    this.notify({ kind: 'rune', playerId: collector.playerId, rune: type });
  }

  private pay(playerId: PlayerId, amount: number): void {
    const w = this.wallets.get(playerId);
    if (w) w.gold += amount;
  }

  // ---- shop ----------------------------------------------------------------------------------

  private shopOpen(): boolean {
    return this.phases.current === 'countdown' || this.phases.current === 'play';
  }

  /** Upgrade a hook track. Silently ignores anything the shop wouldn't offer. */
  private upgrade(playerId: PlayerId, track: HookTrack, toLevel: number): boolean {
    const unit = this.units.get(playerId);
    const w = this.wallets.get(playerId);
    if (!unit || !w) return false;
    const offer = upgradeOffer(track, w.upgrades[track], Math.floor(w.gold), this.config);
    if (!offer?.affordable || offer.toLevel !== toLevel) return false;
    w.gold -= offer.cost;
    w.upgrades[track] = toLevel;
    this.applyUpgrades(unit, w);
    return true;
  }

  private applyUpgrades(unit: Unit, w: Wallet): void {
    const key: Record<HookTrack, string> = {
      speed: HOOK_MOD.speed,
      size: HOOK_MOD.size,
      range: HOOK_MOD.range,
      damage: HOOK_MOD.damage,
    };
    for (const track of HOOK_TRACKS) {
      const bonus =
        trackValue(this.config, track, w.upgrades[track]) - trackValue(this.config, track, 1);
      unit.bonuses[key[track]] = bonus;
    }
  }

  /** Buy, upgrade or restock an item, if it's exactly what the shop offers. */
  private buyItem(playerId: PlayerId, msg: ShopItemPayload): boolean {
    const unit = this.units.get(playerId);
    const w = this.wallets.get(playerId);
    const def = HOOK_ITEMS.get(msg.item);
    if (!unit || !w || !def) return false;
    const { offer, payload } = itemPurchase(
      def,
      unit.items,
      Math.floor(w.gold),
      this.config.economy.maxItems,
    );
    if (!payload || payload.kind !== msg.kind || payload.to !== msg.to) return false;
    if (offer.kind === 'buy' && offer.affordable) this.world.items.grant(unit, offer.slot, def.id);
    else if (offer.kind === 'upgrade' && offer.affordable)
      this.world.items.upgrade(unit, offer.slot);
    else if (offer.kind === 'restock' && offer.affordable) {
      this.world.items.addCharges(unit, offer.slot, def.charges?.perPurchase ?? 0);
    } else return false;
    w.gold -= offer.cost;
    return true;
  }

  private sell(playerId: PlayerId, slot: number): void {
    const unit = this.units.get(playerId);
    const w = this.wallets.get(playerId);
    const item = unit?.items[slot];
    const def = item ? HOOK_ITEMS.get(item.itemId) : undefined;
    if (!unit || !w || !item || !def) return;
    w.gold += sellPrice(def, item.level, item.charges, this.config);
    this.world.items.remove(unit, slot);
  }

  /** Buy the next step of the plan once there's enough gold for it. */
  private botShop(playerId: PlayerId): void {
    const unit = this.units.get(playerId);
    const w = this.wallets.get(playerId);
    if (!unit || !w) return;
    for (const step of BOT_PLAN) {
      if ('track' in step) {
        const level = w.upgrades[step.track];
        if (level >= step.level) continue;
        this.upgrade(playerId, step.track, level + 1);
        return;
      }
      const def = HOOK_ITEMS.get(step.item);
      const slot = this.world.items.slotOf(unit, step.item);
      const level = slot >= 0 ? (unit.items[slot]?.level ?? 0) : 0;
      if (!def || level >= step.level) continue;
      const { payload } = itemPurchase(
        def,
        unit.items,
        Math.floor(w.gold),
        this.config.economy.maxItems,
      );
      if (payload) this.buyItem(playerId, payload);
      return;
    }
  }

  // ---- teams ---------------------------------------------------------------------------------

  /** Each team's bank: where its players spawn (teams without players fill in the rest). */
  private assignSides(): void {
    const taken = new Set<number>();
    for (const t of this.teamDefs) {
      const points = this.roster
        .filter((p) => p.teamId === t.id)
        .map((p) => this.spawns.get(p.id))
        .filter((p): p is Vec2 => !!p);
      if (points.length === 0) continue;
      const avg = {
        x: points.reduce((s, p) => s + p.x, 0) / points.length,
        y: points.reduce((s, p) => s + p.y, 0) / points.length,
      };
      const side = this.river.sideOf(avg);
      this.sides.set(t.id, side);
      taken.add(side);
    }
    for (const t of this.teamDefs) {
      if (this.sides.has(t.id)) continue;
      const side = taken.has(0) ? 1 : 0;
      this.sides.set(t.id, side);
      taken.add(side);
    }
  }

  /** Teams that still have players in the match. */
  private activeTeams(): TeamId[] {
    return this.teamDefs.map((t) => t.id).filter((id) => this.roster.some((p) => p.teamId === id));
  }

  private setFrozen(frozen: boolean): void {
    for (const unit of this.units.values()) {
      unit.frozen = frozen;
      if (frozen) unit.moveTarget = null;
    }
  }
}
