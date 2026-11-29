import {
  Teams,
  debugShove,
  spawnPlayerUnits,
  type CastTarget,
  type MatchContext,
  type MatchController,
  type MatchResult,
  type PlayerId,
  type PlayerInfo,
  type Shape,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import type { LavaArenaSettings } from './definition.js';
import { getLavaMap } from './maps.js';
import { createArenaWorld, shrinkPlatform } from './world.js';

const RESPAWN_SECONDS = 3;

/**
 * Lava Arena match, milestone-3 version: lobby players spawn by team on the chosen map and
 * respawn after dying. Rounds, spells, the shrink timer and scoring arrive in milestone 4;
 * until then the host ends the match from the HUD. Debug actions: cast slot 0 = shove,
 * mode messages `debug.shrink` / `debug.resetPlatform`.
 */
export class LavaArenaMatch implements MatchController {
  readonly world: World;
  private readonly roster: PlayerInfo[];
  private readonly units: Map<PlayerId, Unit>;
  private readonly diedAt = new Map<PlayerId, number>();
  private readonly initialPlatform: Shape | null;

  constructor(
    ctx: MatchContext,
    settings: LavaArenaSettings,
    private readonly config: LavaArenaConfig = LAVA_ARENA_CONFIG,
  ) {
    const map = getLavaMap(settings.map);
    this.world = createArenaWorld(map, config, new Teams(ctx.teams, ctx.friendlyFire), ctx.seed);
    this.initialPlatform = this.world.terrain.region(config.platform.regionId)?.shape ?? null;
    this.roster = [...ctx.players];
    this.units = spawnPlayerUnits(this.world, ctx, () => ({
      renderKey: 'wizard',
      radius: config.wizard.radius,
      maxHp: config.wizard.maxHp,
      moveSpeed: config.wizard.moveSpeed,
      mass: config.wizard.mass,
    }));
  }

  players(): PlayerInfo[] {
    return [...this.roster];
  }

  onPlayerLeave(playerId: PlayerId): void {
    const unit = this.units.get(playerId);
    if (unit) this.world.remove(unit.id);
    this.units.delete(playerId);
    const i = this.roster.findIndex((p) => p.id === playerId);
    if (i >= 0) this.roster.splice(i, 1);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.units.get(playerId);
  }

  onCast(playerId: PlayerId, slot: number, _target: CastTarget): void {
    const unit = this.units.get(playerId);
    if (unit?.alive && slot === 0) debugShove(this.world, unit);
  }

  onModeMessage(_playerId: PlayerId, name: string): void {
    if (name === 'debug.shrink') shrinkPlatform(this.world, this.config);
    else if (name === 'debug.resetPlatform' && this.initialPlatform) {
      this.world.terrain.setRegionShape(this.config.platform.regionId, this.initialPlatform);
    }
  }

  tick(dt: number): void {
    this.world.step(dt);
    const now = this.world.time;
    for (const [playerId, unit] of this.units) {
      if (unit.alive) continue;
      const since = this.diedAt.get(playerId) ?? now;
      this.diedAt.set(playerId, since);
      if (now - since >= RESPAWN_SECONDS) {
        this.world.revive(unit, this.randomPlatformPoint());
        this.diedAt.delete(playerId);
      }
    }
  }

  serializeForPlayer(playerId: PlayerId): unknown {
    const since = this.diedAt.get(playerId);
    return {
      respawnIn:
        since === undefined ? null : Math.max(0, RESPAWN_SECONDS - (this.world.time - since)),
    };
  }

  result(): MatchResult | null {
    return this.roster.length === 0 ? { reason: 'abandoned', winnerTeamIds: [] } : null;
  }

  private randomPlatformPoint(): Vec2 {
    const region = this.world.terrain.region(this.config.platform.regionId);
    if (!region || region.shape.type !== 'circle') {
      return { x: this.world.map.size.width / 2, y: this.world.map.size.height / 2 };
    }
    const { center, radius } = region.shape;
    const r = Math.sqrt(this.world.rng.next()) * radius * 0.6;
    const a = this.world.rng.range(0, Math.PI * 2);
    return { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
  }
}
