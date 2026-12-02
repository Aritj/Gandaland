import {
  add,
  distance,
  dot,
  fromAngle,
  normalize,
  scale,
  sub,
  type BotBrain,
  type Command,
  type EntityId,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { isRune } from './combat.js';
import { HOOK_ID, HOOKED_STATUS, hookCanCatch, hookReach } from './hook.js';
import type { River } from './river.js';
import { rulesFor } from './rules.js';

/** How a bot plays: how fast it reacts, how well it aims, how often it dodges. */
export interface HookBotDifficulty {
  /** Seconds between something happening and the bot acting on it. */
  reaction: number;
  /** Seconds between decisions (±25%). */
  thinkEvery: number;
  /** Largest aiming error either way, in radians. */
  aimError: number;
  /** How much it leads a moving target (0 = where it is, 1 = where it'll be). */
  lead: number;
  /** Chance it sidesteps a hook it sees coming. */
  dodge: number;
  /** Chance per decision that it goes for a rune in reach. */
  runes: number;
}

export type HookBotDifficultyId = 'easy' | 'normal' | 'hard';

export const HOOK_BOT_DIFFICULTY: Readonly<Record<HookBotDifficultyId, HookBotDifficulty>> = {
  easy: { reaction: 0.55, thinkEvery: 0.5, aimError: 0.22, lead: 0.2, dodge: 0.15, runes: 0.3 },
  normal: { reaction: 0.35, thinkEvery: 0.3, aimError: 0.1, lead: 0.6, dodge: 0.45, runes: 0.6 },
  hard: { reaction: 0.2, thinkEvery: 0.18, aimError: 0.04, lead: 0.95, dodge: 0.8, runes: 0.9 },
};

/** How far from the river's bank a bot likes to stand (it moves around in between). */
const BANK_DISTANCE = { min: 90, max: 420 };
const MEMORY_SECONDS = 1.2;
/** A hook that has turned more than this (cosine of the angle) is judged again. */
const JUDGE_AGAIN_DOT = 0.9;

interface Seen {
  id: EntityId;
  pos: Vec2;
  vel: Vec2;
  radius: number;
}

interface Glimpse {
  time: number;
  enemies: Seen[];
  runes: Seen[];
  /** Enemy hooks that can still catch something (flying out, or coming back empty). */
  hooks: Seen[];
}

export interface HookBotOptions {
  river: River;
  difficulty?: HookBotDifficulty;
  random?: () => number;
}

/**
 * A Hook Arena computer player. It decides from what it saw a moment ago (`reaction`), a few
 * times a second:
 * 1. dragged by a hook, or frozen: nothing to do;
 * 2. stranded on the enemy's bank: wait at the river's edge for a teammate to hook it back;
 * 3. an enemy hook coming straight at it: sometimes sidestep;
 * 4. hook ready: a stranded teammate in reach, else an enemy (with lead and some error, and
 *    only with a clear line), else now and then a rune;
 * 5. otherwise wander its own bank, never too far from the river.
 */
export class HookBot implements BotBrain {
  private readonly difficulty: HookBotDifficulty;
  private readonly random: () => number;
  private readonly glimpses: Glimpse[] = [];
  private nextThink = 0;
  private spot: Vec2 | null = null;
  private spotUntil = 0;
  /** Hooks it already decided whether to dodge, and the way each was going then. */
  private readonly judged = new Map<EntityId, Vec2>();

  constructor(private readonly opts: HookBotOptions) {
    this.difficulty = opts.difficulty ?? HOOK_BOT_DIFFICULTY.normal;
    this.random = opts.random ?? Math.random;
  }

  think(world: World, me: Unit): Command | null {
    this.observe(world, me);
    if (me.frozen || world.hasStatus(me, HOOKED_STATUS)) return null;
    if (world.time < this.nextThink) return null;
    const d = this.difficulty;
    this.nextThink = world.time + d.thinkEvery * (0.75 + 0.5 * this.random());
    const seen = this.recall(world.time - d.reaction);
    if (!seen) return null;

    const home = this.homeSide(world, me);
    const river = this.opts.river;
    if (home !== null && river.sideOf(me.pos) !== home) {
      // 2. Stranded: stand at the water's edge, as close to home as it gets.
      const span = river.span(me.pos.y);
      if (span) {
        const x = home === 0 ? span.east + me.radius + 6 : span.west - me.radius - 6;
        if (Math.abs(me.pos.x - x) > 12) return { type: 'move', x, y: me.pos.y };
      }
    }

    // 3. Dodge.
    for (const h of seen.hooks) {
      const dir = normalize(h.vel);
      // Judged already, unless it has turned since (reeled in around a corner).
      const before = this.judged.get(h.id);
      if (before && dot(before, dir) > JUDGE_AGAIN_DOT) continue;
      const toMe = sub(me.pos, h.pos);
      const along = dot(toMe, dir);
      if (along <= 0) continue;
      const miss = Math.abs(toMe.x * dir.y - toMe.y * dir.x);
      if (miss > me.radius + h.radius + 12) continue;
      this.judged.set(h.id, dir);
      if (this.random() >= d.dodge) continue;
      const side = this.random() < 0.5 ? 1 : -1;
      const step = add(
        me.pos,
        scale({ x: -dir.y * side, y: dir.x * side }, me.radius * 3 + h.radius),
      );
      const to = this.onBank(world, me, step, home);
      this.spot = to;
      this.spotUntil = world.time + 0.6;
      return { type: 'move', x: to.x, y: to.y };
    }

    // 4. Hook something.
    const slot = me.abilities.findIndex((s) => s?.abilityId === HOOK_ID);
    const ready = slot >= 0 && world.abilities.cooldownLeft(me.abilities[slot]!) <= 0;
    if (ready && !this.hookOut(world, me)) {
      const reach = hookReach(world, me);
      const target =
        this.strandedAlly(world, me, home, reach.range) ??
        this.bestTarget(world, me, seen.enemies, reach) ??
        (this.random() < d.runes ? this.bestTarget(world, me, seen.runes, reach) : null);
      if (target) {
        const angle = Math.atan2(target.y - me.pos.y, target.x - me.pos.x);
        const dir = fromAngle(angle + (this.random() * 2 - 1) * d.aimError);
        return { type: 'cast', slot, target: { kind: 'direction', x: dir.x, y: dir.y } };
      }
    }

    // 5. Wander its own bank.
    if (!this.spot || world.time >= this.spotUntil || distance(me.pos, this.spot) < 20) {
      this.spot = this.pickSpot(world, me, home);
      this.spotUntil = world.time + 1.2 + this.random() * 2;
      return { type: 'move', x: this.spot.x, y: this.spot.y };
    }
    return null;
  }

  // ---- perception ---------------------------------------------------------------------------

  private observe(world: World, me: Unit): void {
    const enemies: Seen[] = [];
    const runes: Seen[] = [];
    for (const u of world.units()) {
      if (!u.alive || u === me || !world.vision.canSee(me.teamId, u)) continue;
      const seen = { id: u.id, pos: { ...u.pos }, vel: { ...u.vel }, radius: u.radius };
      if (isRune(u)) runes.push(seen);
      else if (world.isEnemy(me, u)) enemies.push(seen);
    }
    const hooks: Seen[] = [];
    for (const p of world.projectiles()) {
      if (p.abilityId !== HOOK_ID || !world.isEnemy(p, me) || !hookCanCatch(p)) continue;
      if (!world.vision.canSee(me.teamId, p)) continue;
      hooks.push({ id: p.id, pos: { ...p.pos }, vel: { ...p.vel }, radius: p.radius });
    }
    this.glimpses.push({ time: world.time, enemies, runes, hooks });
    while (this.glimpses.length > 0 && this.glimpses[0]!.time < world.time - MEMORY_SECONDS) {
      this.glimpses.shift();
    }
  }

  /** The latest glimpse at least as old as `time` (null until it has had time to look). */
  private recall(time: number): Glimpse | null {
    let best: Glimpse | null = null;
    for (const g of this.glimpses) if (g.time <= time + 1e-9) best = g;
    return best;
  }

  // ---- decisions ----------------------------------------------------------------------------

  /** Its team's bank of the river (from the match's rules). */
  private homeSide(world: World, me: Unit): number | null {
    return rulesFor(world).teamSide(me.teamId);
  }

  private hookOut(world: World, me: Unit): boolean {
    for (const p of world.projectiles())
      if (p.ownerId === me.id && p.abilityId === HOOK_ID) return true;
    return false;
  }

  /** A teammate on the wrong bank, in reach: hook them home. */
  private strandedAlly(world: World, me: Unit, home: number | null, range: number): Vec2 | null {
    if (home === null) return null;
    for (const u of world.units()) {
      if (u === me || !u.alive || isRune(u) || !world.isAlly(u, me)) continue;
      if (this.opts.river.sideOf(u.pos) === home || world.hasStatus(u, HOOKED_STATUS)) continue;
      if (distance(u.pos, me.pos) > range + u.radius - me.radius) continue;
      if (this.clearLine(world, me, u.pos, u.id)) return u.pos;
    }
    return null;
  }

  /** Where to aim at the nearest target it can reach with a clear line, leading it. */
  private bestTarget(
    world: World,
    me: Unit,
    targets: readonly Seen[],
    reach: { speed: number; range: number; radius: number },
  ): Vec2 | null {
    const sorted = [...targets].sort((a, b) => distance(a.pos, me.pos) - distance(b.pos, me.pos));
    for (const t of sorted) {
      // Lead: where it'll be when the hook gets there (a couple of refinements).
      let aim = t.pos;
      for (let i = 0; i < 2; i++) {
        const time = distance(me.pos, aim) / reach.speed + this.difficulty.reaction * 0.5;
        aim = add(t.pos, scale(t.vel, time * this.difficulty.lead));
      }
      if (distance(me.pos, aim) > reach.range + me.radius + t.radius * 0.6) continue;
      if (this.clearLine(world, me, aim, t.id)) return aim;
    }
    return null;
  }

  /** Nothing (a rock, a barrier) between it and a point, for a hook-sized chain. */
  private clearLine(world: World, me: Unit, to: Vec2, targetId: EntityId): boolean {
    const hit = world.traceLine(me.pos, to, 10, (u) => u.id === targetId);
    return !hit || hit.unit?.id === targetId;
  }

  /** A spot on its own bank, some way back from the river. */
  private pickSpot(world: World, me: Unit, home: number | null): Vec2 {
    const h = world.map.size.height;
    const y = Math.min(h - 80, Math.max(80, me.pos.y + (this.random() * 2 - 1) * 320));
    const back = BANK_DISTANCE.min + this.random() * (BANK_DISTANCE.max - BANK_DISTANCE.min);
    const span = this.opts.river.span(y);
    if (!span || home === null) return { x: me.pos.x, y };
    const x = home === 0 ? span.west - back : span.east + back;
    return this.onBank(world, me, { x, y }, home);
  }

  /** A point moved onto its own bank (and inside the map). */
  private onBank(world: World, me: Unit, p: Vec2, home: number | null): Vec2 {
    const { width, height } = world.map.size;
    const r = me.radius + 8;
    const out = {
      x: Math.min(width - r, Math.max(r, p.x)),
      y: Math.min(height - r, Math.max(r, p.y)),
    };
    const span = this.opts.river.span(out.y);
    if (span && home !== null) {
      if (home === 0) out.x = Math.min(out.x, span.west - r);
      else out.x = Math.max(out.x, span.east + r);
    }
    return out;
  }
}
