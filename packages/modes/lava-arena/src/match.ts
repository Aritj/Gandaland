import {
  PhaseMachine,
  Teams,
  facingCenter,
  playerSpawnPoints,
  spawnPlayerUnits,
  type DamageEvent,
  type DeathEvent,
  type MatchContext,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type PlayerInfo,
  type Shape,
  type TeamDef,
  type TeamId,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { configForSettings, type LavaArenaSettings } from './definition.js';
import { getLavaMap } from './maps.js';
import { STARTING_LOADOUT } from './spells/index.js';
import type { LavaModeState, LavaPhase, LavaPlayerStats, LavaRoundSummary } from './state.js';
import { createArenaWorld, shrinkPlatform } from './world.js';

/**
 * Lava Arena: a match is a series of rounds. Each round everyone respawns on a fresh platform,
 * the platform shrinks on a timer, and the last team standing wins. Points come from
 * outlasting teams, winning, and kills (see config.scoring). Most points after the last round
 * wins the match.
 */
export class LavaArenaMatch implements MatchController {
  readonly world: World;
  private readonly config: LavaArenaConfig;
  private readonly roster: PlayerInfo[];
  private readonly teamDefs: TeamDef[];
  private readonly units: Map<PlayerId, Unit>;
  private readonly spawns: Map<PlayerId, Vec2>;
  private readonly initialPlatform: Shape | null;
  private readonly phases: PhaseMachine<LavaPhase>;

  private round = 0;
  private shrinkTimer = 0;
  private readonly scores = new Map<TeamId, number>();
  private readonly stats = new Map<PlayerId, LavaPlayerStats>();
  /** Teams knocked out this round, in order. */
  private eliminated: TeamId[] = [];
  private roundKills = new Map<TeamId, number>();
  private lastRound: LavaRoundSummary | null = null;
  private cachedState: { tick: number; state: LavaModeState } | null = null;

  constructor(
    ctx: MatchContext,
    settings: LavaArenaSettings,
    baseConfig: LavaArenaConfig = LAVA_ARENA_CONFIG,
  ) {
    const config = configForSettings(settings, baseConfig);
    this.config = config;
    this.world = createArenaWorld(
      getLavaMap(settings.map),
      config,
      new Teams(ctx.teams, ctx.friendlyFire),
      ctx.seed,
    );
    this.initialPlatform = this.world.terrain.region(config.platform.regionId)?.shape ?? null;
    this.roster = [...ctx.players];
    this.teamDefs = [...ctx.teams];
    this.spawns = playerSpawnPoints(this.world, ctx);
    this.units = spawnPlayerUnits(this.world, ctx, () => ({
      renderKey: 'wizard',
      radius: config.wizard.radius,
      maxHp: config.wizard.maxHp,
      moveSpeed: config.wizard.moveSpeed,
      mass: config.wizard.mass,
    }));
    for (const unit of this.units.values()) {
      STARTING_LOADOUT.forEach((id, slot) => this.world.abilities.grant(unit, slot, id));
    }
    for (const t of ctx.teams) this.scores.set(t.id, 0);
    for (const p of ctx.players) this.stats.set(p.id, { id: p.id, kills: 0, deaths: 0, damage: 0 });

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
          next: () => (this.round >= r.count ? 'matchEnd' : 'countdown'),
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
    if (!unit) return;
    this.world.remove(unit.id);
    this.units.delete(playerId);
    if (this.phases.current === 'round') this.checkElimination(unit.teamId);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  onModeMessage(): void {
    // No mode messages yet (the shop arrives in milestone 6).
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

  serializeForPlayer(): LavaModeState {
    if (this.cachedState?.tick === this.world.tick) return this.cachedState.state;
    const phase = this.phases.current;
    const state: LavaModeState = {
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
    };
    this.cachedState = { tick: this.world.tick, state };
    return state;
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

  // ---- rounds --------------------------------------------------------------------------------

  private startRound(): void {
    this.round++;
    this.eliminated = [];
    this.roundKills = new Map();
    this.world.clearProjectiles();
    if (this.initialPlatform) {
      this.world.terrain.setRegionShape(this.config.platform.regionId, this.initialPlatform);
    }
    for (const [playerId, unit] of this.units) {
      this.respawn(playerId, unit);
      this.world.abilities.resetCooldowns(unit);
      unit.frozen = true;
    }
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

    // Each team scores for every team placed below it.
    const s = this.config.scoring;
    const pointsGained: Record<TeamId, number> = {};
    let below = placements.reduce((n, group) => n + group.length, 0);
    for (const group of placements) {
      below -= group.length;
      for (const teamId of group) pointsGained[teamId] = below * s.perTeamOutlasted;
    }
    const winnerTeamId = survivors.length === 1 ? (survivors[0] ?? null) : null;
    if (winnerTeamId) pointsGained[winnerTeamId] = (pointsGained[winnerTeamId] ?? 0) + s.winBonus;
    for (const [teamId, kills] of this.roundKills) {
      pointsGained[teamId] = (pointsGained[teamId] ?? 0) + kills * s.kill;
    }
    for (const [teamId, pts] of Object.entries(pointsGained)) {
      this.scores.set(teamId, (this.scores.get(teamId) ?? 0) + pts);
    }
    this.lastRound = { round: this.round, placements, pointsGained, winnerTeamId };
  }

  private onDeath(e: DeathEvent): void {
    if (this.phases.current !== 'round') return;
    const victim = this.world.getUnit(e.unitId);
    if (!victim?.playerId) return;
    const vs = this.stats.get(victim.playerId);
    if (vs) vs.deaths++;
    const killer = e.killerId !== null ? this.world.getUnit(e.killerId) : undefined;
    if (killer?.playerId && killer.teamId && this.world.isEnemy(killer, victim)) {
      const ks = this.stats.get(killer.playerId);
      if (ks) ks.kills++;
      this.roundKills.set(killer.teamId, (this.roundKills.get(killer.teamId) ?? 0) + 1);
    }
    this.checkElimination(victim.teamId);
  }

  private onDamage(e: DamageEvent): void {
    if (this.phases.current !== 'round' || e.sourceId === null || e.sourceId === e.targetId) return;
    const source = this.world.getUnit(e.sourceId);
    const target = this.world.getUnit(e.targetId);
    if (!source?.playerId || !target || !this.world.isEnemy(source, target)) return;
    const s = this.stats.get(source.playerId);
    if (s) s.damage += e.amount;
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
