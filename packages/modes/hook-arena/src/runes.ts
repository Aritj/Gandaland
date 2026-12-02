import {
  Layer,
  MOD,
  STATUS_TAGS,
  distance,
  type EntityId,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { HOOK_ARENA_CONFIG, type HookArenaConfig } from './config.js';
import { RUNE_RENDER_PREFIX, damageEnemiesInRadius } from './combat.js';
import { RUNE_DYNAMITE_STATUS, deflectHook } from './hook.js';
import { HOOK_MOD } from './mods.js';

export const RUNE_TYPES = ['gold', 'haste', 'shield', 'fire', 'dynamite', 'thunder'] as const;
export type RuneType = (typeof RUNE_TYPES)[number];

export interface RuneInfo {
  name: string;
  icon: string;
  /** 0xRRGGBB */
  color: number;
  description: string;
  /** How long it lasts on you (0: instant). */
  seconds: number;
}

export const RUNE_GOLD = 40;
const SHIELD_AURA = { radius: 130, dps: 20 };

export const RUNES: Record<RuneType, RuneInfo> = {
  gold: {
    name: 'Gold',
    icon: '🪙',
    color: 0xfacc15,
    description: `+${RUNE_GOLD} gold`,
    seconds: 0,
  },
  haste: {
    name: 'Haste',
    icon: '💨',
    color: 0x38bdf8,
    description: 'Run 40% faster and hook 30% faster',
    seconds: 10,
  },
  shield: {
    name: 'Shield',
    icon: '🛡️',
    color: 0xa78bfa,
    description: 'Enemy hooks glance off you, and enemies next to you burn',
    seconds: 10,
  },
  fire: {
    name: 'Fire',
    icon: '🔥',
    color: 0xf97316,
    description: 'Your hook leaves a trail of fire',
    seconds: 12,
  },
  dynamite: {
    name: 'Dynamite',
    icon: '🧨',
    color: 0xef4444,
    description: 'Your next hook explodes when it catches something or runs out of chain',
    seconds: 20,
  },
  thunder: {
    name: 'Thunder',
    icon: '⚡',
    color: 0xfde047,
    description: 'Catches call down lightning that arcs to nearby enemies and lights them up',
    seconds: 12,
  },
};

/** A rune's effect on whoever collected it (gold is the match's business). */
export function applyRune(world: World, unit: Unit, type: RuneType): void {
  if (type === 'gold') return;
  const info = RUNES[type];
  const base = { id: `rune-${type}`, duration: info.seconds, color: info.color };
  switch (type) {
    case 'haste':
      world.addStatus(unit, {
        ...base,
        mods: { [MOD.moveSpeedPct]: 0.4, [HOOK_MOD.speedPct]: 0.3 },
      });
      return;
    case 'fire':
      world.addStatus(unit, { ...base, mods: { [HOOK_MOD.fireTrail]: 25 } });
      return;
    case 'dynamite':
      world.addStatus(unit, {
        ...base,
        id: RUNE_DYNAMITE_STATUS,
        mods: { [HOOK_MOD.dynamite]: 70 },
      });
      return;
    case 'thunder':
      world.addStatus(unit, { ...base, mods: { [HOOK_MOD.thunder]: 25 } });
      return;
    case 'shield':
      world.addStatus(unit, {
        ...base,
        hooks: {
          onTick(w, self, _status, dt) {
            const { radius, dps } = SHIELD_AURA;
            damageEnemiesInRadius(w, self, self.pos, radius, dps * dt, 'rune:shield');
          },
          interceptProjectile: (w, self, _status, p) => w.isEnemy(p, self) && deflectHook(w, p),
        },
      });
      return;
  }
}

interface Drift {
  type: RuneType;
  path: Vec2[];
  next: number;
}

/**
 * Runes drift along the river, one at a time on a timer, alternating direction. A hook that
 * catches one collects it (see `collect`); one that makes it to the end of the river is gone.
 */
export class RuneRiver {
  private readonly drifting = new Map<EntityId, Drift>();
  private downstream = true;

  constructor(
    private readonly world: World,
    private readonly lane: readonly Vec2[],
    private readonly config: HookArenaConfig = HOOK_ARENA_CONFIG,
  ) {}

  /** Put a rune at the head of the river (a random type unless given). */
  spawn(type?: RuneType): Unit {
    const kind = type ?? this.world.rng.pick(RUNE_TYPES);
    const path = this.downstream ? [...this.lane] : [...this.lane].reverse();
    this.downstream = !this.downstream;
    const start = path[0] ?? { x: 0, y: 0 };
    const rune = this.world.spawnUnit({
      pos: start,
      teamId: null,
      renderKey: `${RUNE_RENDER_PREFIX}${kind}`,
      radius: this.config.runes.radius,
      maxHp: 1,
      moveSpeed: this.config.runes.speed,
      sight: 0,
    });
    // Hooks catch runes, but nobody bumps into them; they float over the river.
    rune.layers = Layer.Unit;
    rune.collidesWith = Layer.Projectile;
    this.world.addStatus(rune, { id: 'rune', duration: 1e9, tags: [STATUS_TAGS.flying] });
    this.drifting.set(rune.id, { type: kind, path, next: 1 });
    this.steer(rune);
    return rune;
  }

  /** Steer every rune along the river; the ones that reach its end are gone. */
  tick(): void {
    for (const [id, drift] of [...this.drifting]) {
      const rune = this.world.getUnit(id);
      if (!rune) {
        this.drifting.delete(id);
        continue;
      }
      const target = drift.path[drift.next];
      if (target && distance(rune.pos, target) < 2) drift.next++;
      if (drift.next >= drift.path.length) {
        this.world.remove(id);
        this.drifting.delete(id);
      } else {
        this.steer(rune);
      }
    }
  }

  typeOf(unit: Unit): RuneType | undefined {
    return this.drifting.get(unit.id)?.type;
  }

  /** `collector` takes a rune: it's gone, and its effect applies. Returns its type. */
  collect(collector: Unit, rune: Unit): RuneType | undefined {
    const type = this.typeOf(rune);
    if (!type) return undefined;
    this.world.remove(rune.id);
    this.drifting.delete(rune.id);
    applyRune(this.world, collector, type);
    return type;
  }

  /** Runes on the river right now. */
  runes(): Unit[] {
    return [...this.drifting.keys()]
      .map((id) => this.world.getUnit(id))
      .filter((u): u is Unit => !!u);
  }

  clear(): void {
    for (const id of this.drifting.keys()) this.world.remove(id);
    this.drifting.clear();
  }

  private steer(rune: Unit): void {
    const drift = this.drifting.get(rune.id);
    const target = drift?.path[drift.next];
    if (target) rune.moveTarget = { ...target };
  }
}
