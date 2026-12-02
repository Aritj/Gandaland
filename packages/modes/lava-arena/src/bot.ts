import {
  add,
  angleOf,
  distance,
  dot,
  fromAngle,
  length,
  lerp,
  nearestSafeSpot,
  normalize,
  scale,
  statsAt,
  sub,
  type BotBrain,
  type Command,
  type EntityId,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';

/** How a bot plays: how fast it reacts, how often it decides, how well it aims and defends. */
export interface BotDifficulty {
  /**
   * Seconds between something happening and the bot noticing it (it decides from what the
   * world looked like this long ago). Human reaction is around 0.2–0.3 s.
   */
  reaction: number;
  /** Random ± variation of the reaction time, per decision. */
  reactionJitter: number;
  /** Seconds between decisions (±25%). */
  thinkEvery: number;
  /** Largest aiming error either way, in radians (point spells also miss by distance). */
  aimError: number;
  /** How much it leads a moving target (0 = aims where it saw them, 1 = fully predicts). */
  lead: number;
  /** Chance it blinks out of the lava in time, or raises a shield against a projectile. */
  defense: number;
  /**
   * The Blink + Shockwave combo: chance per second, while it could do it (both ready, an enemy
   * within a blink of Shockwave range), that it goes for it.
   */
  comboPerSecond: number;
  /** Seconds between landing the blink and the Shockwave (a person's quick follow-up). */
  comboDelay: number;
}

export type BotDifficultyId = 'easy' | 'normal' | 'hard';

export const BOT_DIFFICULTY: Readonly<Record<BotDifficultyId, BotDifficulty>> = {
  easy: {
    reaction: 0.6,
    reactionJitter: 0.15,
    thinkEvery: 0.45,
    aimError: 0.35,
    lead: 0,
    defense: 0.3,
    comboPerSecond: 0.03, // rarely
    comboDelay: 0.3,
  },
  normal: {
    reaction: 0.38,
    reactionJitter: 0.1,
    thinkEvery: 0.28,
    aimError: 0.16,
    lead: 0.5,
    defense: 0.65,
    comboPerSecond: 0.12, // from time to time
    comboDelay: 0.18,
  },
  hard: {
    reaction: 0.22,
    reactionJitter: 0.05,
    thinkEvery: 0.15,
    aimError: 0.06,
    lead: 0.9,
    defense: 0.95,
    comboPerSecond: 0.75, // whenever it can
    comboDelay: 0.08,
  },
};

/** Spells a bot aims at enemies, most valuable first. */
const ATTACKS = ['meteor', 'lightning', 'gravity-well', 'homing-orb', 'boomerang', 'fireball'];
/** Seconds of observations kept (enough for the slowest reaction). */
const MEMORY_SECONDS = 1.5;
/** Pathfinding grid cell size (world units). */
const GRID_CELL = 40;

interface SeenUnit {
  id: EntityId;
  pos: Vec2;
  /** Walking plus knockback velocity. */
  vel: Vec2;
  radius: number;
}

interface SeenProjectile {
  pos: Vec2;
  vel: Vec2;
}

/** What the bot saw on one tick. */
interface Glimpse {
  time: number;
  enemies: SeenUnit[];
  /** Enemy projectiles. */
  projectiles: SeenProjectile[];
  /** Its own position and knockback (it reacts to being knocked around with a delay too). */
  me: { pos: Vec2; knockbackVel: Vec2 };
}

export interface LavaBotOptions {
  /** Region id of the shrinking platform. */
  platformRegionId: string;
  difficulty?: BotDifficulty;
  random?: () => number;
}

/**
 * A Lava Arena computer player.
 *
 * It sees the world with a delay (`difficulty.reaction`): every tick it records what it can
 * see, and decides from the record of a moment ago. A blink into range followed by a quick
 * Shockwave lands before it can respond, just like against a person.
 *
 * Priorities, re-evaluated a few times per second:
 * 1. near the edge or in the lava: walk back to the middle (blink if it noticed being knocked
 *    out, if it reacts in time);
 * 2. an enemy projectile about to hit: Spell Shield, if it has one (and reacts in time);
 * 3. now and then (more often on harder difficulties) the Blink + Shockwave combo: blink to the
 *    enemy's side facing the middle of the arena, then Shockwave them toward the lava;
 * 4. an enemy in range: Shockwave up close, otherwise its best ready attack spell, aimed with
 *    some lead and some error;
 * 5. otherwise drift to a spot at a comfortable distance from the nearest enemy.
 * Dashes and the trickier spells (Swap, Tether, Thrust, Invisibility) it leaves alone.
 */
export class LavaBot implements BotBrain {
  private readonly difficulty: BotDifficulty;
  private readonly random: () => number;
  private readonly glimpses: Glimpse[] = [];
  private nextThink = 0;
  /** When the planned Shockwave of a Blink + Shockwave combo goes off. */
  private comboShockAt: number | null = null;
  /** When the last decision was made (for per-second chances). */
  private lastThink: number | null = null;
  private spot: Vec2 | null = null;
  private spotUntil = 0;
  /** Whether it will manage to blink out of the current edge emergency (rolled once each time). */
  private panic: boolean | null = null;
  /** Walkable cells for pathfinding, for one terrain version. */
  private grid: { version: number; cols: number; rows: number; walkable: Uint8Array } | null = null;

  constructor(private readonly opts: LavaBotOptions) {
    this.difficulty = opts.difficulty ?? BOT_DIFFICULTY.normal;
    this.random = opts.random ?? Math.random;
  }

  think(world: World, me: Unit): Command | null {
    this.observe(world, me);
    if (me.frozen) return null;
    // The second half of a combo is planned, not a reaction: it comes right after the blink.
    if (this.comboShockAt !== null && world.time >= this.comboShockAt - 1e-9) {
      this.comboShockAt = null;
      const shock = this.readySlot(world, me, 'shockwave');
      if (shock >= 0) return { type: 'cast', slot: shock, target: { kind: 'self' } };
    }
    if (world.time < this.nextThink) return null;
    const d = this.difficulty;
    const sinceLastThink = this.lastThink === null ? 0 : world.time - this.lastThink;
    this.lastThink = world.time;
    this.nextThink = world.time + d.thinkEvery * (0.75 + 0.5 * this.random());
    const reaction = Math.max(0, d.reaction + (this.random() * 2 - 1) * d.reactionJitter);
    const seen = this.recall(world.time - reaction); // null until it has had time to look

    const { center, radius } = this.platform(world);
    const out = sub(me.pos, center);
    const fromCenter = length(out);
    const safe = Math.max(60, radius - me.radius - 40);

    // 1. Danger: standing in lava (a lake, a moat, past the edge) or close to the edge.
    // Walking to safety uses where it is now; the emergency blink waits until it has noticed.
    const inLava = world.terrain.isHazard(me.pos);
    if (inLava || fromCenter > safe) {
      const inward = fromCenter > 1 ? scale(out, -1 / fromCenter) : { x: 0, y: 0 };
      // Thrown past the platform (maybe far off the map): look for ground from its edge.
      const edge = add(center, scale(out, (radius - me.radius - 40) / Math.max(1, fromCenter)));
      const from = !inLava ? add(me.pos, scale(inward, 80)) : fromCenter > radius ? edge : me.pos;
      const home = nearestSafeSpot(world, from, me.radius + 8);
      const blink = this.readySlot(world, me, 'blink');
      if (blink >= 0 && seen && this.noticedDanger(world, seen, center, radius, me.radius)) {
        this.panic ??= this.random() < d.defense;
        if (this.panic) {
          return { type: 'cast', slot: blink, target: { kind: 'point', x: home.x, y: home.y } };
        }
      }
      this.spot = null;
      return { type: 'move', x: home.x, y: home.y };
    }
    this.panic = null;
    if (!seen) return null;

    // 2. Incoming projectile it has seen coming.
    const shield = this.readySlot(world, me, 'spell-shield');
    if (shield >= 0 && this.projectileIncoming(seen, me, reaction) && this.random() < d.defense) {
      return { type: 'cast', slot: shield, target: { kind: 'self' } };
    }

    // 3. Attack, based on where it saw the nearest enemy.
    const enemy = this.nearest(seen.enemies, me.pos);
    if (enemy) {
      const combo = this.comboLanding(world, me, enemy, center, reaction);
      if (combo && this.random() < 1 - (1 - d.comboPerSecond) ** sinceLastThink) {
        this.comboShockAt = world.time + d.comboDelay;
        return { type: 'cast', slot: combo.blink, target: { kind: 'point', ...combo.at } };
      }
      const dist = distance(me.pos, enemy.pos);
      const shock = this.readySlot(world, me, 'shockwave');
      if (shock >= 0 && dist <= this.stat(world, me, shock, 'radius', 0) + enemy.radius - 4) {
        return { type: 'cast', slot: shock, target: { kind: 'self' } };
      }
      for (const id of ATTACKS) {
        const slot = this.readySlot(world, me, id);
        if (slot < 0) continue;
        const range = this.stat(world, me, slot, 'range', Infinity);
        if (dist > range + enemy.radius * 0.5) continue;
        const speed = this.stat(world, me, slot, 'speed', 0);
        const aim = this.aim(me, enemy, speed, reaction);
        return { type: 'cast', slot, target: { kind: 'point', x: aim.x, y: aim.y } };
      }
    }

    // 5. Positioning.
    if (!this.spot || world.time >= this.spotUntil || distance(me.pos, this.spot) < 24) {
      this.spot = this.pickSpot(world, me, enemy, center, safe);
      this.spotUntil = world.time + 1 + this.random() * 1.5;
      return { type: 'move', x: this.spot.x, y: this.spot.y };
    }
    return null;
  }

  // ---- perception ---------------------------------------------------------------------------

  /** Record what it can see this tick (never invisible enemies, nor any in the fog). */
  private observe(world: World, me: Unit): void {
    const enemies: SeenUnit[] = [];
    for (const u of world.units()) {
      if (!u.alive || u === me || !world.isEnemy(me, u)) continue;
      if (!world.vision.canSee(me.teamId, u)) continue;
      enemies.push({
        id: u.id,
        pos: { ...u.pos },
        vel: add(u.vel, u.knockbackVel),
        radius: u.radius,
      });
    }
    const projectiles: SeenProjectile[] = [];
    for (const p of world.projectiles()) {
      if (world.isEnemy(p, me)) projectiles.push({ pos: { ...p.pos }, vel: { ...p.vel } });
    }
    this.glimpses.push({
      time: world.time,
      enemies,
      projectiles,
      me: { pos: { ...me.pos }, knockbackVel: { ...me.knockbackVel } },
    });
    while ((this.glimpses[0]?.time ?? Infinity) < world.time - MEMORY_SECONDS) {
      this.glimpses.shift();
    }
  }

  /** The latest observation made at or before `time`. */
  private recall(time: number): Glimpse | null {
    for (let i = this.glimpses.length - 1; i >= 0; i--) {
      const g = this.glimpses[i] as Glimpse;
      if (g.time <= time + 1e-9) return g;
    }
    return null;
  }

  /** Did it see itself in the lava, or flying fast toward lava? */
  private noticedDanger(
    world: World,
    seen: Glimpse,
    center: Vec2,
    radius: number,
    myRadius: number,
  ): boolean {
    const { pos, knockbackVel } = seen.me;
    if (world.terrain.isHazard(pos)) return true;
    const out = sub(pos, center);
    const fromCenter = length(out);
    if (fromCenter > radius - myRadius * 0.5) return true;
    if (fromCenter > 1 && dot(knockbackVel, scale(out, 1 / fromCenter)) > 300) return true;
    // Knocked toward a lake or a moat.
    return (
      length(knockbackVel) > 250 && world.terrain.isHazard(add(pos, scale(knockbackVel, 0.35)))
    );
  }

  /** Can it walk straight from `from` to `to` without stepping in lava? */
  private safePath(world: World, from: Vec2, to: Vec2): boolean {
    const steps = Math.max(1, Math.ceil(distance(from, to) / 24));
    for (let i = 1; i <= steps; i++) {
      if (world.terrain.isHazard(lerp(from, to, i / steps))) return false;
    }
    return true;
  }

  /** A seen enemy projectile that will hit it soon enough to be worth a shield. */
  private projectileIncoming(seen: Glimpse, me: Unit, reaction: number): boolean {
    for (const p of seen.projectiles) {
      const speed = length(p.vel);
      if (speed < 1) continue;
      const toMe = sub(me.pos, p.pos);
      const along = dot(toMe, p.vel) / speed; // distance along its flight path
      if (along <= 0) continue; // moving away
      const miss = Math.abs(toMe.x * p.vel.y - toMe.y * p.vel.x) / speed;
      // It has already flown for `reaction` seconds since it was seen.
      const arrivesIn = along / speed - reaction;
      if (miss < me.radius + 24 && arrivesIn > 0 && arrivesIn < 0.5) return true;
    }
    return false;
  }

  private nearest(units: readonly SeenUnit[], from: Vec2): SeenUnit | null {
    let best: SeenUnit | null = null;
    let bestD = Infinity;
    for (const u of units) {
      const d = distance(u.pos, from);
      if (d < bestD) [best, bestD] = [u, d];
    }
    return best;
  }

  // ---- acting --------------------------------------------------------------------------------

  /**
   * Where to aim: where it saw the enemy, moved along their velocity for the time since then
   * plus the flight time (scaled by `lead`), plus random error.
   */
  private aim(me: Unit, enemy: SeenUnit, speed: number, reaction: number): Vec2 {
    const d = this.difficulty;
    const flight = speed > 0 ? distance(me.pos, enemy.pos) / speed : 0;
    const target = add(enemy.pos, scale(enemy.vel, (reaction + flight) * d.lead));
    const dist = distance(me.pos, target);
    const angle = angleOf(sub(target, me.pos)) + (this.random() * 2 - 1) * d.aimError;
    const range = dist * (1 + (this.random() * 2 - 1) * d.aimError * 0.5); // point spells
    return add(me.pos, fromAngle(angle, range));
  }

  /**
   * Where to blink for a Blink + Shockwave combo on `enemy`: right beside them, on their side
   * facing the middle of the arena, so the blast throws them outward. Null when it can't: Blink
   * or Shockwave isn't ready, they're already in Shockwave range (just cast it), out of blink
   * reach, or the landing spot is lava.
   */
  private comboLanding(
    world: World,
    me: Unit,
    enemy: SeenUnit,
    center: Vec2,
    reaction: number,
  ): { blink: number; at: Vec2 } | null {
    const blink = this.readySlot(world, me, 'blink');
    const shock = this.readySlot(world, me, 'shockwave');
    if (blink < 0 || shock < 0) return null;
    const d = this.difficulty;
    const reach = this.stat(world, me, shock, 'radius', 0) + enemy.radius - 4;
    if (distance(me.pos, enemy.pos) <= reach) return null;
    // Where the enemy will be by now (it saw them `reaction` ago), as well as it can predict.
    const there = add(enemy.pos, scale(enemy.vel, reaction * d.lead));
    const toCenter = sub(center, there);
    const inward = length(toCenter) > 1 ? normalize(toCenter) : normalize(sub(me.pos, there));
    const gap = enemy.radius + me.radius + 12;
    const miss = fromAngle(this.random() * Math.PI * 2, this.random() * d.aimError * 120);
    const at = add(add(there, scale(inward, gap)), miss);
    if (distance(me.pos, at) > this.stat(world, me, blink, 'range', 0)) return null;
    if (world.terrain.isHazard(at)) return null;
    return { blink, at };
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

  /**
   * Somewhere to stand: at a comfortable distance from the enemy (or anywhere, without one),
   * inside the platform, on solid ground, and reachable without wading through lava.
   */
  private pickSpot(
    world: World,
    me: Unit,
    enemy: SeenUnit | null,
    center: Vec2,
    safe: number,
  ): Vec2 {
    const fireball = me.abilities.findIndex((s) => s?.abilityId === 'fireball');
    const keep = this.stat(world, me, fireball, 'range', 400) * 0.75;
    for (let attempt = 0; attempt < 8; attempt++) {
      let spot: Vec2;
      if (enemy) {
        const away =
          angleOf(sub(me.pos, enemy.pos)) + (this.random() - 0.5) * (1.2 + attempt * 0.4);
        spot = add(enemy.pos, fromAngle(away, keep));
      } else {
        spot = add(center, fromAngle(this.random() * Math.PI * 2, this.random() * safe * 0.6));
      }
      // Stay well inside the platform.
      const off = sub(spot, center);
      const max = safe * 0.85;
      if (length(off) > max) spot = add(center, scale(normalize(off), max));
      if (world.terrain.isHazard(spot)) continue;
      const step = this.route(world, me.pos, spot);
      if (step) return step;
    }
    return nearestSafeSpot(world, me.pos, me.radius + 8); // stay put on solid ground
  }

  /**
   * Where to walk next toward `to` without touching lava: straight there if that's safe,
   * otherwise along a path over solid ground (across bridges, around rings): the farthest
   * point on it that can be reached in a straight safe line. Null when `to` can't be reached.
   */
  private route(world: World, from: Vec2, to: Vec2): Vec2 | null {
    if (this.safePath(world, from, to)) return to;
    const grid = this.walkGrid(world);
    const cell = (p: Vec2): number => {
      const cx = Math.min(grid.cols - 1, Math.max(0, Math.floor(p.x / GRID_CELL)));
      const cy = Math.min(grid.rows - 1, Math.max(0, Math.floor(p.y / GRID_CELL)));
      return cy * grid.cols + cx;
    };
    const centerOf = (c: number): Vec2 => ({
      x: ((c % grid.cols) + 0.5) * GRID_CELL,
      y: (Math.floor(c / grid.cols) + 0.5) * GRID_CELL,
    });
    const start = cell(from);
    const goal = cell(to);
    if (!grid.walkable[goal]) return null;
    // Breadth-first search over walkable cells (8 directions).
    const cameFrom = new Int32Array(grid.walkable.length).fill(-1);
    cameFrom[start] = start;
    const queue = [start];
    for (let head = 0; head < queue.length && cameFrom[goal] === -1; head++) {
      const c = queue[head] as number;
      const cx = c % grid.cols;
      const cy = Math.floor(c / grid.cols);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= grid.cols || ny >= grid.rows) {
            continue;
          }
          const n = ny * grid.cols + nx;
          if (cameFrom[n] !== -1 || !grid.walkable[n]) continue;
          cameFrom[n] = c;
          queue.push(n);
        }
      }
    }
    if (cameFrom[goal] === -1) return null;
    const path: number[] = [];
    for (let c = goal; c !== start; c = cameFrom[c] as number) path.push(c);
    path.reverse(); // from the first step to the goal
    // Head for the farthest point of the path that's a straight safe walk away.
    for (let i = path.length - 1; i >= 0; i--) {
      const p = i === path.length - 1 ? to : centerOf(path[i] as number);
      if (this.safePath(world, from, p)) return p;
    }
    return path.length > 0 ? centerOf(path[0] as number) : null;
  }

  /** Which coarse grid cells are solid ground (rebuilt when the terrain changes). */
  private walkGrid(world: World): { cols: number; rows: number; walkable: Uint8Array } {
    if (this.grid?.version === world.terrain.version) return this.grid;
    const cols = Math.ceil(world.map.size.width / GRID_CELL);
    const rows = Math.ceil(world.map.size.height / GRID_CELL);
    const walkable = new Uint8Array(cols * rows);
    const m = GRID_CELL * 0.3;
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const x = (cx + 0.5) * GRID_CELL;
        const y = (cy + 0.5) * GRID_CELL;
        const solid = [
          [0, 0],
          [m, 0],
          [-m, 0],
          [0, m],
          [0, -m],
        ].every(([ox, oy]) => !world.terrain.isHazard({ x: x + (ox ?? 0), y: y + (oy ?? 0) }));
        walkable[cy * cols + cx] = solid ? 1 : 0;
      }
    }
    this.grid = { version: world.terrain.version, cols, rows, walkable };
    return this.grid;
  }
}
