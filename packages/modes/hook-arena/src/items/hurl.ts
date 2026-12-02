import {
  STATUS_TAGS,
  defineItem,
  lerp,
  type BaseItemStats,
  type Unit,
  type World,
} from '@gandaland/engine';
import { brutesNear, damageEnemiesInRadius } from '../combat.js';
import { releaseFromHooks } from '../hook.js';

export const HURLED_STATUS = 'hurled';
const FLIGHT_SECONDS = 0.55;
const LANDING_RADIUS = 110;

interface HurlStats extends BaseItemStats {
  cooldown: number;
  range: number;
  /** How close someone has to be to be picked up. */
  grab: number;
  damage: number;
}

/** Who a brute would pick up: the nearest other brute in reach that may be thrown. */
export function hurlVictim(world: World, caster: Unit, grab: number): Unit | undefined {
  return brutesNear(world, caster.pos, caster.radius + grab).find(
    (u) => u.id !== caster.id && world.canAffect(caster, u, 'knockback'),
  );
}

/**
 * Pick up the nearest brute (enemy or ally) and throw them at a point. Enemies near the
 * landing spot take damage, including the one thrown. Finish off someone you just hooked in,
 * or throw a teammate back over the river.
 */
export const hurl = defineItem<HurlStats>({
  id: 'hurl',
  name: 'Hurl',
  description:
    'Pick up the nearest brute next to you and throw them. Enemies where they land take damage, the thrown one included.',
  icon: '🤾',
  color: 0xea580c,
  cost: 110,
  upgradeCosts: [80, 110],
  targeting: 'point',
  levels: [
    { cooldown: 22, range: 650, grab: 160, damage: 30 },
    { cooldown: 18, range: 700, grab: 160, damage: 45 },
    { cooldown: 14, range: 750, grab: 160, damage: 60 },
  ],
  canUse: ({ world, caster }, _target, s) => !!hurlVictim(world, caster, s.grab),
  onUse({ world, caster, cause }, target, s) {
    if (target.kind !== 'point') return;
    const victim = hurlVictim(world, caster, s.grab);
    if (!victim) return;
    releaseFromHooks(world, victim);
    world.creditHit(victim, caster, cause);
    const from = { ...victim.pos };
    const to = target.point;
    world.addStatus(victim, {
      id: HURLED_STATUS,
      duration: FLIGHT_SECONDS,
      source: caster,
      tags: [STATUS_TAGS.flying, STATUS_TAGS.stunned],
      color: 0xea580c,
    });
    world.emitEffect({ kind: 'hurl', pos: from, to, teamId: caster.teamId });
    world.spawnZone({
      owner: caster,
      pos: to,
      radius: 0,
      lifetime: FLIGHT_SECONDS,
      renderKey: 'none',
      hooks: {
        onTick(w, zone, dt) {
          const t = Math.min(1, (w.time + dt - zone.createdAt) / FLIGHT_SECONDS);
          victim.pos = lerp(from, to, t);
          victim.moveTarget = null;
          victim.knockbackVel = { x: 0, y: 0 };
        },
        onExpire(w) {
          if (!victim.alive) return;
          victim.pos = { ...to };
          w.emitEffect({ kind: 'hurl-land', pos: { ...to }, radius: LANDING_RADIUS });
          const thrower = w.getUnit(caster.id);
          if (thrower) damageEnemiesInRadius(w, thrower, to, LANDING_RADIUS, s.damage, cause);
        },
      },
    });
  },
  describe: (s) => [`Landing damage ${s.damage}`, `Range ${s.range}`, `Cooldown ${s.cooldown}s`],
});
