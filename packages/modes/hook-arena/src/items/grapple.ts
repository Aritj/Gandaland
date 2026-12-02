import {
  STATUS_TAGS,
  add,
  defineItem,
  distance,
  normalize,
  scale,
  sub,
  type BaseItemStats,
  type Link,
  type World,
} from '@gandaland/engine';
import { HOOKED_STATUS } from '../hook.js';
import { rulesFor } from '../rules.js';

export const GRAPPLE_STATUS = 'grappling';
const COLOR = 0x78716c;

interface GrappleStats extends BaseItemStats {
  cooldown: number;
  range: number;
  /** How fast it reels you in. */
  speed: number;
}

/**
 * Click a rock on your side of the river: a chain pulls you to it, over anything in the way.
 * The way home when you've been dragged across.
 */
export const grapple = defineItem<GrappleStats>({
  id: 'grapple',
  name: 'Grapple',
  description:
    'Click a rock on your own side of the river to be pulled to it, over anything in the way. Your way home after being dragged across.',
  icon: '⚓',
  color: COLOR,
  cost: 100,
  upgradeCosts: [80, 110],
  targeting: 'unit',
  targetsObstacles: true,
  levels: [
    { cooldown: 18, range: 700, speed: 1100 },
    { cooldown: 14, range: 850, speed: 1200 },
    { cooldown: 10, range: 1000, speed: 1300 },
  ],
  canUse({ world, caster }, target) {
    if (target.kind !== 'obstacle' || world.hasStatus(caster, HOOKED_STATUS)) return false;
    const rock = target.obstacle;
    if (world.terrain.sample(rock.pos).type.impassable) return false; // a rock in the river
    const rules = rulesFor(world);
    const home = rules.teamSide(caster.teamId);
    return home === null || rules.sideOf(rock.pos) === home;
  },
  onUse({ world, caster, itemId }, target, s) {
    if (target.kind !== 'obstacle') return;
    const rock = target.obstacle;
    const seconds = distance(caster.pos, rock.pos) / s.speed + 0.5;
    world.addStatus(caster, {
      id: GRAPPLE_STATUS,
      duration: seconds,
      tags: [STATUS_TAGS.flying, STATUS_TAGS.rooted],
      color: COLOR,
    });
    world.emitEffect({
      kind: 'grapple',
      pos: { ...caster.pos },
      to: { ...rock.pos },
      teamId: caster.teamId,
    });
    const done = (w: World, link: Link): void => {
      w.remove(link.id);
      const u = w.getUnit(link.a);
      if (u) w.removeStatus(u, GRAPPLE_STATUS);
    };
    world.spawnLink({
      owner: caster,
      abilityId: itemId,
      renderKey: 'grapple',
      a: caster,
      b: rock,
      lifetime: seconds,
      hooks: {
        onTick(w, link, dt) {
          const u = w.getUnit(link.a);
          const anchor = w.get(link.b);
          if (!u || !anchor) return;
          // Caught by a hook on the way: the hook wins.
          if (w.hasStatus(u, HOOKED_STATUS)) return done(w, link);
          u.moveTarget = null;
          u.knockbackVel = { x: 0, y: 0 };
          const stop = anchor.radius + u.radius + 2;
          const d = distance(u.pos, anchor.pos);
          const step = s.speed * dt;
          if (d - step <= stop) {
            u.pos = add(anchor.pos, scale(normalize(sub(u.pos, anchor.pos)), stop));
            done(w, link);
          } else {
            u.pos = add(u.pos, scale(normalize(sub(anchor.pos, u.pos)), step));
          }
        },
        onExpire: (w, link) => done(w, link),
        onBreak: (w, link) => done(w, link),
      },
    });
  },
  describe: (s) => [`Range ${s.range}`, `Cooldown ${s.cooldown}s`],
});
