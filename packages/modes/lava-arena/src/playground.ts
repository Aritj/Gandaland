import {
  Teams,
  distance,
  fromAngle,
  normalize,
  scale,
  sub,
  type CastTarget,
  type MapDefinition,
  type MatchController,
  type MatchPlayer,
  type PlayerId,
  type PlayerInfo,
  type Shape,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { LAVA_ARENA_MODE_ID } from './maps.js';
import { createArenaWorld, shrinkPlatform, spawnWizard } from './world.js';

/** Distinct, readable player colors (FFA). */
export const PLAYER_COLORS = [
  0x60a5fa, 0xf87171, 0x4ade80, 0xfacc15, 0xc084fc, 0xfb923c, 0x2dd4bf, 0xf472b6, 0xa3e635,
  0x93c5fd, 0xfca5a5, 0xe5e7eb,
] as const;

const PLAYER_RESPAWN_SECONDS = 3;
const DUMMY_RESPAWN_SECONDS = 2;
const DUMMY_TEAM = 'dummies';

interface Slot {
  info: PlayerInfo;
  unit: Unit;
  diedAt: number | null;
}

/**
 * Milestone-2 shared playground: everyone who connects gets a wizard in one FFA arena with a
 * couple of target dummies, and respawns after dying. No rounds, spells or shop yet: those
 * come with the real Lava Arena match in milestones 4–6. Debug actions:
 * cast slot 0 = shove nearby units, mode messages `debug.shrink` / `debug.resetPlatform`.
 */
export class LavaPlayground implements MatchController {
  readonly modeId = LAVA_ARENA_MODE_ID;
  readonly world: World;
  private readonly slots = new Map<PlayerId, Slot>();
  private readonly dummies: { unit: Unit; diedAt: number | null }[] = [];
  private readonly initialPlatform: Shape | null;

  constructor(
    map: MapDefinition,
    private readonly config: LavaArenaConfig = LAVA_ARENA_CONFIG,
    dummyCount = 2,
  ) {
    const teams = new Teams([{ id: DUMMY_TEAM, name: 'Dummies', color: 0x78716c }]);
    this.world = createArenaWorld(map, config, teams);
    this.initialPlatform = this.world.terrain.region(config.platform.regionId)?.shape ?? null;
    for (let i = 0; i < dummyCount; i++) {
      const unit = spawnWizard(
        this.world,
        { pos: this.randomPlatformPoint(), teamId: DUMMY_TEAM },
        config,
      );
      this.dummies.push({ unit, diedAt: null });
    }
  }

  players(): PlayerInfo[] {
    return [...this.slots.values()].map((s) => s.info);
  }

  onPlayerJoin(player: MatchPlayer): void {
    if (this.slots.has(player.id)) return;
    const used = new Set([...this.slots.values()].map((s) => s.info.color));
    const color =
      PLAYER_COLORS.find((c) => !used.has(c)) ??
      PLAYER_COLORS[this.slots.size % PLAYER_COLORS.length]!;
    const teamId = `p:${player.id}`;
    this.world.teams.add({ id: teamId, name: player.name, color });
    const unit = spawnWizard(
      this.world,
      { pos: this.randomPlatformPoint(), teamId, playerId: player.id },
      this.config,
    );
    this.slots.set(player.id, {
      info: { id: player.id, name: player.name, teamId, color },
      unit,
      diedAt: null,
    });
  }

  onPlayerLeave(playerId: PlayerId): void {
    const slot = this.slots.get(playerId);
    if (!slot) return;
    this.world.remove(slot.unit.id);
    this.world.teams.remove(slot.info.teamId);
    this.slots.delete(playerId);
  }

  controlledUnit(playerId: PlayerId): Unit | undefined {
    return this.slots.get(playerId)?.unit;
  }

  onCast(playerId: PlayerId, slot: number, _target: CastTarget): void {
    const unit = this.controlledUnit(playerId);
    if (unit?.alive && slot === 0) this.debugShove(unit);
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
    for (const s of [...this.slots.values(), ...this.dummies]) {
      if (s.unit.alive) continue;
      s.diedAt ??= now;
      const delay = s.unit.playerId ? PLAYER_RESPAWN_SECONDS : DUMMY_RESPAWN_SECONDS;
      if (now - s.diedAt >= delay) {
        this.world.revive(s.unit, this.randomPlatformPoint());
        s.diedAt = null;
      }
    }
  }

  serializeForPlayer(playerId: PlayerId): unknown {
    const slot = this.slots.get(playerId);
    if (!slot || slot.unit.alive || slot.diedAt === null) return { respawnIn: null };
    return {
      respawnIn: Math.max(0, PLAYER_RESPAWN_SECONDS - (this.world.time - slot.diedAt)),
    };
  }

  /** Debug stand-in for Shockwave: push nearby units away and nick them. */
  private debugShove(caster: Unit): void {
    const radius = 220;
    for (const unit of this.world.units()) {
      if (unit === caster || !unit.alive) continue;
      const d = distance(unit.pos, caster.pos);
      if (d > radius) continue;
      const dir =
        d > 1
          ? normalize(sub(unit.pos, caster.pos))
          : fromAngle(this.world.rng.range(0, Math.PI * 2));
      const strength = 900 * (1 - (d / radius) * 0.5);
      this.world.applyKnockback(unit, scale(dir, strength), { source: caster, cause: 'debug' });
      this.world.dealDamage(unit, 8, { source: caster, cause: 'debug' });
    }
  }

  private randomPlatformPoint(): Vec2 {
    const region = this.world.terrain.region(this.config.platform.regionId);
    if (!region || region.shape.type !== 'circle') {
      return { x: this.world.map.size.width / 2, y: this.world.map.size.height / 2 };
    }
    const { center, radius } = region.shape;
    const r = Math.sqrt(this.world.rng.next()) * radius * 0.6;
    return addPolar(center, r, this.world.rng.range(0, Math.PI * 2));
  }
}

function addPolar(c: Vec2, r: number, angle: number): Vec2 {
  return { x: c.x + Math.cos(angle) * r, y: c.y + Math.sin(angle) * r };
}
