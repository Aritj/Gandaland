import {
  defineAbility,
  distance,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
} from '@gandaland/engine';

export interface GravityWellStats extends BaseAbilityStats {
  range: number;
  radius: number;
  duration: number;
  /** Pull acceleration toward the center (px/s²). */
  pull: number;
}

/** A lasting vortex on the ground that drags every enemy inside toward its center. */
export const gravityWell = defineAbility<GravityWellStats>({
  id: 'gravity-well',
  name: 'Gravity Well',
  description:
    'Open a vortex that drags enemies inside it toward its center. Pairs well with Meteor.',
  icon: '🌀',
  color: 0x8b5cf6,
  targeting: 'point',
  cost: 14,
  upgradeCosts: [7, 9, 11, 13],
  levels: [
    { cooldown: 14, range: 550, radius: 170, duration: 3, pull: 500 },
    { cooldown: 13.5, range: 590, radius: 185, duration: 3.25, pull: 575 },
    { cooldown: 13, range: 630, radius: 200, duration: 3.5, pull: 650 },
    { cooldown: 12, range: 670, radius: 215, duration: 3.75, pull: 725 },
    { cooldown: 11, range: 700, radius: 230, duration: 4, pull: 800 },
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'point') return;
    world.spawnZone({
      owner: caster,
      abilityId,
      renderKey: 'gravity-well',
      pos: target.point,
      radius: s.radius,
      lifetime: s.duration,
      hooks: {
        onTick(w, zone, dt) {
          const source = w.getUnit(caster.id) ?? null;
          for (const unit of w.unitsInRadius(zone.pos, zone.radius)) {
            if (unit.id === caster.id) continue;
            const d = distance(unit.pos, zone.pos);
            if (d < 12) continue; // already in the middle
            const dir = normalize(sub(zone.pos, unit.pos));
            // applyKnockback applies friendly fire, and keeps kill credit fresh.
            w.applyKnockback(unit, scale(dir, s.pull * dt), { source, cause });
          }
        },
      },
    });
  },
  describe: (s) => [
    `Radius ${s.radius}`,
    `Pull ${s.pull}`,
    `Duration ${s.duration}s`,
    `Range ${s.range}`,
    `Cooldown ${s.cooldown}s`,
  ],
});
