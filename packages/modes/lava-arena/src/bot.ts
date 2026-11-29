import {
  add,
  angleOf,
  distance,
  dot,
  fromAngle,
  length,
  normalize,
  scale,
  statsAt,
  sub,
  type BotBrain,
  type Command,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';

/** Spells a bot aims at enemies, most valuable first. */
const ATTACKS = ['meteor', 'lightning', 'gravity-well', 'homing-orb', 'boomerang', 'fireball'];

export interface LavaBotOptions {
  /** Region id of the shrinking platform. */
  platformRegionId: string;
  /** 0 (sloppy, slow) to 1 (sharp, quick). */
  skill?: number;
  random?: () => number;
}

/**
 * A Lava Arena computer player. Priorities, re-evaluated a few times per second:
 * 1. near the edge or in the lava: get back to the middle (blink if knocked out hard);
 * 2. an enemy projectile about to hit: Spell Shield, if it has one;
 * 3. an enemy in range: Shockwave up close, otherwise the best ready attack spell, aimed
 *    with a little lead (and a little error, by skill);
 * 4. otherwise drift to a spot at a comfortable distance from the nearest enemy.
 * Movement, dashes and the trickier spells (Swap, Tether, Thrust, Invisibility) it leaves alone.
 */
export class LavaBot implements BotBrain {
  private nextThink = 0;
  private spot: Vec2 | null = null;
  private spotUntil = 0;
  private readonly skill: number;
  private readonly random: () => number;

  constructor(private readonly opts: LavaBotOptions) {
    this.skill = Math.min(1, Math.max(0, opts.skill ?? 0.6));
    this.random = opts.random ?? Math.random;
  }

  think(world: World, me: Unit): Command | null {
    if (me.frozen || world.time < this.nextThink) return null;
    this.nextThink = world.time + 0.12 + (1 - this.skill) * 0.3 * this.random();

    const { center, radius } = this.platform(world);
    const out = sub(me.pos, center);
    const fromCenter = length(out);
    const safe = Math.max(60, radius - me.radius - 40);

    // 1. Edge danger.
    if (fromCenter > safe) {
      const outwardDir = fromCenter > 1 ? scale(out, 1 / fromCenter) : { x: 1, y: 0 };
      const flyingOut = dot(me.knockbackVel, outwardDir);
      const home = add(center, scale(outwardDir, Math.min(radius * 0.3, fromCenter)));
      const blink = this.readySlot(world, me, 'blink');
      if (blink >= 0 && (fromCenter > radius - me.radius * 0.5 || flyingOut > 300)) {
        return { type: 'cast', slot: blink, target: { kind: 'point', x: home.x, y: home.y } };
      }
      this.spot = null;
      return { type: 'move', x: home.x, y: home.y };
    }

    // 2. Incoming projectile.
    const shield = this.readySlot(world, me, 'spell-shield');
    if (shield >= 0 && this.projectileIncoming(world, me)) {
      return { type: 'cast', slot: shield, target: { kind: 'self' } };
    }

    // 3. Attack.
    const enemy = this.nearestEnemy(world, me);
    if (enemy) {
      const d = distance(me.pos, enemy.pos);
      const shock = this.readySlot(world, me, 'shockwave');
      if (shock >= 0 && d <= this.stat(world, me, shock, 'radius', 0) + enemy.radius - 4) {
        return { type: 'cast', slot: shock, target: { kind: 'self' } };
      }
      for (const id of ATTACKS) {
        const slot = this.readySlot(world, me, id);
        if (slot < 0) continue;
        const range = this.stat(world, me, slot, 'range', Infinity);
        if (d > range + enemy.radius * 0.5) continue;
        const aim = this.aim(me, enemy, this.stat(world, me, slot, 'speed', 0), d);
        return { type: 'cast', slot, target: { kind: 'point', x: aim.x, y: aim.y } };
      }
    }

    // 4. Positioning.
    if (!this.spot || world.time >= this.spotUntil || distance(me.pos, this.spot) < 24) {
      this.spot = this.pickSpot(world, me, enemy, center, safe);
      this.spotUntil = world.time + 1 + this.random() * 1.5;
      return { type: 'move', x: this.spot.x, y: this.spot.y };
    }
    return null;
  }

  private platform(world: World): { center: Vec2; radius: number } {
    const shape = world.terrain.region(this.opts.platformRegionId)?.shape;
    if (shape?.type === 'circle') return { center: shape.center, radius: shape.radius };
    const { width, height } = world.map.size;
    return { center: { x: width / 2, y: height / 2 }, radius: Math.min(width, height) / 2 };
  }

  /** Slot index of an owned ability that's off cooldown, or -1. */
  private readySlot(world: World, me: Unit, abilityId: string): number {
    const slot = me.abilities.findIndex((s) => s?.abilityId === abilityId);
    const s = me.abilities[slot];
    return s && world.abilities.cooldownLeft(s) <= 0 ? slot : -1;
  }

  /** A numeric stat of the ability in `slot` at its current level. */
  private stat(world: World, me: Unit, slot: number, key: string, fallback: number): number {
    const s = me.abilities[slot];
    const def = s ? world.abilities.definition(s) : undefined;
    if (!s || !def) return fallback;
    const value = (statsAt(def, s.level) as unknown as Record<string, unknown>)[key];
    return typeof value === 'number' ? value : fallback;
  }

  private nearestEnemy(world: World, me: Unit): Unit | null {
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const u of world.units()) {
      if (!u.alive || u === me || !world.isEnemy(me, u) || world.isHidden(u)) continue;
      const d = distance(u.pos, me.pos);
      if (d < bestD) [best, bestD] = [u, d];
    }
    return best;
  }

  private projectileIncoming(world: World, me: Unit): boolean {
    for (const p of world.projectiles()) {
      if (!world.isEnemy(p, me)) continue;
      const toMe = sub(me.pos, p.pos);
      if (length(toMe) < 160 && dot(p.vel, toMe) > 0) return true;
    }
    return false;
  }

  /** Where to aim: lead a moving target a bit, plus some error for lower skill. */
  private aim(me: Unit, enemy: Unit, speed: number, d: number): Vec2 {
    const moving = add(enemy.vel, enemy.knockbackVel);
    const lead = speed > 0 ? (d / speed) * this.skill : 0;
    const target = add(enemy.pos, scale(moving, lead));
    const error = (this.random() - 0.5) * (1 - this.skill) * 0.5; // radians
    const dir = angleOf(sub(target, me.pos)) + error;
    return add(me.pos, fromAngle(dir, distance(me.pos, target)));
  }

  private pickSpot(world: World, me: Unit, enemy: Unit | null, center: Vec2, safe: number): Vec2 {
    let spot: Vec2;
    if (enemy) {
      const fireball = me.abilities.findIndex((s) => s?.abilityId === 'fireball');
      const keep = this.stat(world, me, fireball, 'range', 400) * 0.75;
      const away = angleOf(sub(me.pos, enemy.pos)) + (this.random() - 0.5) * 1.2;
      spot = add(enemy.pos, fromAngle(away, keep));
    } else {
      spot = add(center, fromAngle(this.random() * Math.PI * 2, this.random() * safe * 0.6));
    }
    // Stay well inside the platform.
    const off = sub(spot, center);
    const max = safe * 0.85;
    return length(off) > max ? add(center, scale(normalize(off), max)) : spot;
  }
}
