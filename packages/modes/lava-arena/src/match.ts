import {
  PhaseMachine,
  Teams,
  facingCenter,
  playerSpawnPoints,
  shopOffer,
  spawnPlayerUnits,
  type DamageEvent,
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
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { configForSettings, type LavaArenaSettings } from './definition.js';
import { RANDOM_MAP_ID, generateLavaLayout, generateLavaMap, type LavaLayout } from './map-gen.js';
import { getLavaMap } from './maps.js';
import { SHOP_MESSAGES, parseShopBuy, parseShopReady } from './shop.js';
import { LAVA_SPELLS, STARTING_LOADOUT } from './spells/index.js';
import type {
  LavaIncome,
  LavaModeState,
  LavaPhase,
  LavaPlayerStats,
  LavaRoundSummary,
  LavaWalletState,
  LavaBreakdown,
  LavaBreakdownEntry,
} from './state.js';
import { createArenaWorld, shrinkPlatform } from './world.js';

interface Wallet {
  gold: number;
  income: LavaIncome | null;
}

/** What bots buy between rounds, in order of preference (spells they know how to use). */
const BOT_WISH_LIST = [
  'fireball',
  'homing-orb',
  'shockwave',
  'meteor',
  'blink',
  'lightning',
  'gravity-well',
  'boomerang',
  'spell-shield',
];

type SharedState = Omit<LavaModeState, 'you'>;

/** Stands in for "the lava" as a source of damage and kills in round breakdowns. */
const LAVA = '~lava';
const pairKey = (from: string, to: string): string => `${from}|${to}`;

/**
 * Lava Arena: a match is a series of rounds. Each round everyone respawns on a fresh platform,
 * the platform shrinks on a timer, and the last team standing wins. Points come from
 * outlasting teams, winning, and kills (see config.scoring). Most points after the last round
 * wins the match.
 *
 * Between rounds everyone is paid gold (config.economy) and gets a timed shop phase to buy new
 * spells and upgrade the ones they have.
 *
 * Flow: countdown → round → roundEnd → shop → countdown → ... → roundEnd → matchEnd → over.
 */
export class LavaArenaMatch implements MatchController {
  readonly world: World;
  private readonly config: LavaArenaConfig;
  private readonly roster: PlayerInfo[];
  private readonly teamDefs: TeamDef[];
  private readonly units: Map<PlayerId, Unit>;
  private spawns: Map<PlayerId, Vec2>;
  private readonly ctx: MatchContext;
  /** "Random" map: a new layout every round. */
  private readonly randomMap: boolean;
  /** The map's own layout (round 1, and every round on fixed maps). */
  private readonly firstLayout: LavaLayout;
  private readonly phases: PhaseMachine<LavaPhase>;

  private round = 0;
  private shrinkTimer = 0;
  private readonly scores = new Map<TeamId, number>();
  private readonly stats = new Map<PlayerId, LavaPlayerStats>();
  private readonly wallets = new Map<PlayerId, Wallet>();
  private readonly shopReady = new Set<PlayerId>();
  /** Teams knocked out this round, in order. */
  private eliminated: TeamId[] = [];
  private roundKills = new Map<PlayerId, number>();
  /** This round's damage by "from|to" (from: a player id, or LAVA). */
  private readonly roundDamage = new Map<string, number>();
  /** This round's kills, as "killer|victim" (killer: a player id, or LAVA). */
  private readonly roundKillPairs = new Set<string>();
  /** Last round's breakdown per player. */
  private readonly breakdowns = new Map<PlayerId, LavaBreakdown>();
  private lastRound: LavaRoundSummary | null = null;
  private cachedState: { tick: number; state: SharedState } | null = null;

  constructor(
    ctx: MatchContext,
    settings: LavaArenaSettings,
    baseConfig: LavaArenaConfig = LAVA_ARENA_CONFIG,
  ) {
    const config = configForSettings(settings, baseConfig);
    this.config = config;
    this.ctx = ctx;
    this.randomMap = settings.map === RANDOM_MAP_ID;
    const map = this.randomMap ? generateLavaMap(ctx.seed, config) : getLavaMap(settings.map);
    this.firstLayout = { regions: map.regions, obstacles: map.obstacles, spawns: map.spawns };
    this.world = createArenaWorld(map, config, new Teams(ctx.teams, ctx.friendlyFire), ctx.seed);
    this.roster = [...ctx.players];
    this.teamDefs = [...ctx.teams];
    this.spawns = playerSpawnPoints(this.world, ctx);
    this.units = spawnPlayerUnits(
      this.world,
      ctx,
      () => ({
        renderKey: 'wizard',
        radius: config.wizard.radius,
        maxHp: config.wizard.maxHp,
        moveSpeed: config.wizard.moveSpeed,
        mass: config.wizard.mass,
        sight: config.wizard.sight,
      }),
      this.spawns,
    );
    for (const unit of this.units.values()) {
      STARTING_LOADOUT.forEach((id, slot) => this.world.abilities.grant(unit, slot, id));
    }
    for (const t of ctx.teams) this.scores.set(t.id, 0);
    for (const p of ctx.players) {
      this.stats.set(p.id, { id: p.id, kills: 0, deaths: 0, damage: 0 });
      this.wallets.set(p.id, { gold: config.economy.startingGold, income: null });
    }

    this.world.events.on('death', (e) => this.onDeath(e));
    this.world.events.on('damage', (e) => this.onDamage(e));

    const r = config.rounds;
    this.phases = new PhaseMachine<LavaPhase>(
      {
        countdown: {
          duration: r.countdownSeconds,
          onEnter: () => this.startRound(),
          onExit: () => {
            this.reviveFallen(); // nobody should start a round dead
            this.setFrozen(false);
          },
          next: () => 'round',
        },
        round: {
          duration: r.timeLimitSeconds,
          onEnter: () => (this.shrinkTimer = 0),
          onTick: (dt) => this.tickRound(dt),
          next: () => 'roundEnd',
        },
        roundEnd: {
          duration: r.roundEndSeconds,
          onEnter: () => this.endRound(),
          next: () => (this.round >= r.count ? 'matchEnd' : 'shop'),
        },
        shop: {
          duration: r.shopSeconds,
          onEnter: () => {
            for (const p of this.roster) {
              if (!p.bot) continue;
              this.botShop(p.id);
              this.shopReady.add(p.id); // bots never hold up the next round
            }
          },
          onExit: () => this.shopReady.clear(),
          onTick: () => {
            if (this.roster.every((p) => this.shopReady.has(p.id))) this.phases.go('countdown');
          },
          next: () => 'countdown',
        },
        matchEnd: {
          duration: r.matchEndSeconds,
          onEnter: () => this.setFrozen(true),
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
    const unit = this.units.get(playerId);
    const i = this.roster.findIndex((p) => p.id === playerId);
    if (i >= 0) this.roster.splice(i, 1);
    this.shopReady.delete(playerId);
    if (!unit) return;
    this.world.remove(unit.id);
    this.units.delete(playerId);
    if (this.phases.current === 'round') this.checkElimination(unit.teamId);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  /** Under fog of war, a player whose whole team is out of the round watches all of it. */
  seesEverything(playerId: PlayerId): boolean {
    const teamId = this.units.get(playerId)?.teamId;
    return ![...this.units.values()].some((u) => u.teamId === teamId && u.alive);
  }

  onModeMessage(playerId: PlayerId, name: string, payload: unknown): void {
    if (this.phases.current !== 'shop') return;
    if (name === SHOP_MESSAGES.buy) {
      const msg = parseShopBuy(payload);
      if (msg) this.buy(playerId, msg.ability, msg.toLevel);
    } else if (name === SHOP_MESSAGES.ready) {
      const msg = parseShopReady(payload);
      if (msg?.ready) this.shopReady.add(playerId);
      else if (msg) this.shopReady.delete(playerId);
    }
  }

  tick(dt: number): void {
    this.world.step(dt);
    // Fewer than two teams left in the match (others left): wrap up.
    const phase = this.phases.current;
    if (this.activeTeams().length < 2 && phase !== 'matchEnd' && phase !== 'over') {
      this.phases.go('matchEnd');
    }
    this.phases.tick(dt);
  }

  serializeForPlayer(playerId: PlayerId): LavaModeState {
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
        points: this.scores.get(t.id) ?? 0,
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

  // ---- state ---------------------------------------------------------------------------------

  /** The part of the state that's the same for everyone (built once per tick). */
  private sharedState(): SharedState {
    if (this.cachedState?.tick === this.world.tick) return this.cachedState.state;
    const phase = this.phases.current;
    const state: SharedState = {
      phase,
      timeLeft: this.phases.timeLeft,
      round: this.round,
      rounds: this.config.rounds.count,
      shrinkIn:
        phase === 'round'
          ? Math.max(0, this.config.platform.shrinkIntervalSeconds - this.shrinkTimer)
          : null,
      scores: this.teamDefs.map((t) => ({ teamId: t.id, points: this.scores.get(t.id) ?? 0 })),
      stats: [...this.stats.values()].map((s) => ({ ...s, damage: Math.round(s.damage) })),
      lastRound: this.lastRound,
      maxSpells: this.config.economy.maxSpells,
      shopReady: [...this.shopReady],
    };
    this.cachedState = { tick: this.world.tick, state };
    return state;
  }

  private walletState(playerId: PlayerId): LavaWalletState | null {
    const w = this.wallets.get(playerId);
    if (!w) return null;
    return {
      gold: w.gold,
      income: w.income,
      ready: this.shopReady.has(playerId),
      breakdown: this.breakdowns.get(playerId) ?? null,
    };
  }

  // ---- shop ----------------------------------------------------------------------------------

  /** Buy a spell or upgrade it. Silently ignores anything the shop wouldn't offer. */
  private buy(playerId: PlayerId, abilityId: string, toLevel: number): void {
    const unit = this.units.get(playerId);
    const wallet = this.wallets.get(playerId);
    const def = LAVA_SPELLS.get(abilityId);
    if (!unit || !wallet || !def) return;
    const offer = shopOffer(def, unit.abilities, wallet.gold, this.config.economy.maxSpells);
    if (offer.kind !== 'buy' && offer.kind !== 'upgrade') return;
    if (!offer.affordable || offer.toLevel !== toLevel) return;
    if (offer.kind === 'buy') this.world.abilities.grant(unit, offer.slot, def.id);
    else this.world.abilities.upgrade(unit, offer.slot);
    wallet.gold -= offer.cost;
  }

  /** One pass down the bots' wish list, buying or upgrading whatever it can afford. */
  private botShop(playerId: PlayerId): void {
    const unit = this.units.get(playerId);
    const wallet = this.wallets.get(playerId);
    if (!unit || !wallet) return;
    for (const id of BOT_WISH_LIST) {
      const def = LAVA_SPELLS.get(id);
      if (!def) continue;
      const offer = shopOffer(def, unit.abilities, wallet.gold, this.config.economy.maxSpells);
      if ((offer.kind === 'buy' || offer.kind === 'upgrade') && offer.affordable) {
        this.buy(playerId, id, offer.toLevel);
      }
    }
  }

  // ---- rounds --------------------------------------------------------------------------------

  private startRound(): void {
    this.round++;
    this.eliminated = [];
    this.roundKills = new Map();
    this.roundDamage.clear();
    this.roundKillPairs.clear();
    this.world.clearTransient(); // projectiles, meteor markers, wells, tethers
    // A fresh arena: a new layout on Random maps, otherwise the map's own (unshrunk) again.
    const layout =
      this.randomMap && this.round > 1
        ? generateLavaLayout(this.ctx.seed + this.round * 7919, this.config)
        : this.firstLayout;
    this.applyLayout(layout);
    for (const [playerId, unit] of this.units) {
      this.respawn(playerId, unit);
      this.world.abilities.resetCooldowns(unit);
      unit.frozen = true;
    }
  }

  /** Terrain, boulders (all intact again) and spawn points for a round. */
  private applyLayout(layout: LavaLayout): void {
    this.world.terrain.setRegions(layout.regions);
    for (const o of [...this.world.obstacles()]) this.world.remove(o.id);
    for (const o of layout.obstacles) {
      this.world.spawnObstacle({
        pos: o.center,
        radius: o.radius,
        color: o.color ?? null,
        blocksUnits: o.blocksUnits,
        blocksProjectiles: o.blocksProjectiles,
        ...(o.hp !== undefined ? { hp: o.hp } : {}),
      });
    }
    this.spawns = playerSpawnPoints(this.world, this.ctx, layout.spawns);
  }

  private respawn(playerId: PlayerId, unit: Unit): void {
    const pos = this.spawns.get(playerId) ?? unit.pos;
    this.world.revive(unit, pos);
    unit.facing = facingCenter(this.world, pos);
  }

  private reviveFallen(): void {
    for (const [playerId, unit] of this.units) if (!unit.alive) this.respawn(playerId, unit);
  }

  private tickRound(dt: number): void {
    this.shrinkTimer += dt;
    const interval = this.config.platform.shrinkIntervalSeconds;
    if (this.shrinkTimer >= interval) {
      this.shrinkTimer -= interval;
      shrinkPlatform(this.world, this.config);
    }
    if (this.aliveTeams().length <= 1) this.phases.go('roundEnd');
  }

  private endRound(): void {
    this.setFrozen(true);
    const survivors = this.aliveTeams();
    const placements: TeamId[][] = [];
    if (survivors.length > 0) placements.push(survivors);
    for (let i = this.eliminated.length - 1; i >= 0; i--) {
      const t = this.eliminated[i] as TeamId;
      if (!survivors.includes(t)) placements.push([t]);
    }

    // How many teams each team outlasted (placed below it).
    const outlasted = new Map<TeamId, number>();
    let below = placements.reduce((n, group) => n + group.length, 0);
    for (const group of placements) {
      below -= group.length;
      for (const teamId of group) outlasted.set(teamId, below);
    }
    const winnerTeamId = survivors.length === 1 ? (survivors[0] ?? null) : null;

    // Points: each team scores for every team placed below it, the winner and kills add more.
    const s = this.config.scoring;
    const pointsGained: Record<TeamId, number> = {};
    const addPoints = (teamId: TeamId, pts: number): void => {
      pointsGained[teamId] = (pointsGained[teamId] ?? 0) + pts;
    };
    for (const [teamId, n] of outlasted) addPoints(teamId, n * s.perTeamOutlasted);
    if (winnerTeamId) addPoints(winnerTeamId, s.winBonus);
    for (const [playerId, kills] of this.roundKills) {
      const teamId = this.roster.find((p) => p.id === playerId)?.teamId;
      if (teamId) addPoints(teamId, kills * s.kill);
    }
    for (const [teamId, pts] of Object.entries(pointsGained)) {
      this.scores.set(teamId, (this.scores.get(teamId) ?? 0) + pts);
    }
    this.lastRound = { round: this.round, placements, pointsGained, winnerTeamId };
    this.payRound(outlasted, winnerTeamId);
    this.buildBreakdowns();
  }

  /** Gold for every player still in the match, itemized so the shop can show why. */
  private payRound(outlasted: Map<TeamId, number>, winnerTeamId: TeamId | null): void {
    const e = this.config.economy;
    for (const p of this.roster) {
      const wallet = this.wallets.get(p.id);
      if (!wallet) continue;
      const n = p.teamId ? (outlasted.get(p.teamId) ?? 0) : 0;
      const kills = this.roundKills.get(p.id) ?? 0;
      const parts = [
        { label: 'Round income', amount: e.roundIncome },
        { label: `Outlasted ${n} ${n === 1 ? 'rival' : 'rivals'}`, amount: n * e.perTeamOutlasted },
        { label: 'Last one standing', amount: winnerTeamId === p.teamId ? e.winBonus : 0 },
        { label: kills === 1 ? '1 kill' : `${kills} kills`, amount: kills * e.perKill },
      ].filter((part) => part.amount > 0);
      const total = parts.reduce((sum, part) => sum + part.amount, 0);
      wallet.gold += total;
      wallet.income = { round: this.round, total, parts };
    }
  }

  private onDeath(e: DeathEvent): void {
    if (this.phases.current !== 'round') return;
    const victim = this.world.getUnit(e.unitId);
    if (!victim?.playerId) return;
    const vs = this.stats.get(victim.playerId);
    if (vs) vs.deaths++;
    const killer = e.killerId !== null ? this.world.getUnit(e.killerId) : undefined;
    if (killer?.playerId && this.world.isEnemy(killer, victim)) {
      const ks = this.stats.get(killer.playerId);
      if (ks) ks.kills++;
      this.roundKills.set(killer.playerId, (this.roundKills.get(killer.playerId) ?? 0) + 1);
      this.roundKillPairs.add(pairKey(killer.playerId, victim.playerId));
    } else if (e.cause.startsWith('hazard:')) {
      this.roundKillPairs.add(pairKey(LAVA, victim.playerId)); // nobody to blame but the lava
    }
    this.checkElimination(victim.teamId);
  }

  private onDamage(e: DamageEvent): void {
    if (this.phases.current !== 'round') return;
    const source = e.sourceId !== null ? this.world.getUnit(e.sourceId) : undefined;
    const target = this.world.getUnit(e.targetId);
    if (!target?.playerId) return;
    // Round breakdown: player → player, or the lava → player.
    const from = source?.playerId ?? (e.cause.startsWith('hazard:') ? LAVA : null);
    if (from !== null && from !== target.playerId) {
      const key = pairKey(from, target.playerId);
      this.roundDamage.set(key, (this.roundDamage.get(key) ?? 0) + e.amount);
    }
    if (!source?.playerId || source === target || !this.world.isEnemy(source, target)) return;
    const s = this.stats.get(source.playerId);
    if (s) s.damage += e.amount;
  }

  /** Each player's view of the round: who they hurt (and killed), who hurt (and killed) them. */
  private buildBreakdowns(): void {
    const pairs = new Set([...this.roundDamage.keys(), ...this.roundKillPairs]);
    const lines = [...pairs].map((key) => {
      const [from = '', to = ''] = key.split('|');
      return {
        from,
        to,
        damage: Math.round(this.roundDamage.get(key) ?? 0),
        killed: this.roundKillPairs.has(key),
      };
    });
    const byDamage = (a: LavaBreakdownEntry, b: LavaBreakdownEntry): number =>
      Number(b.killed) - Number(a.killed) || b.damage - a.damage;
    this.breakdowns.clear();
    for (const p of this.roster) {
      this.breakdowns.set(p.id, {
        round: this.round,
        dealt: lines
          .filter((l) => l.from === p.id)
          .map((l) => ({ playerId: l.to, damage: l.damage, killed: l.killed }))
          .sort(byDamage),
        taken: lines
          .filter((l) => l.to === p.id)
          .map((l) => ({
            playerId: l.from === LAVA ? null : l.from,
            damage: l.damage,
            killed: l.killed,
          }))
          .sort(byDamage),
      });
    }
  }

  private checkElimination(teamId: TeamId | null): void {
    if (!teamId || this.eliminated.includes(teamId)) return;
    const anyAlive = [...this.units.values()].some((u) => u.teamId === teamId && u.alive);
    if (!anyAlive) this.eliminated.push(teamId);
  }

  /** Teams that still have a living wizard. */
  private aliveTeams(): TeamId[] {
    return this.activeTeams().filter((t) =>
      [...this.units.values()].some((u) => u.teamId === t && u.alive),
    );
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
