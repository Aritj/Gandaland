import {
  Layer,
  STATUS_TAGS,
  add,
  defineAbility,
  distance,
  normalize,
  scale,
  sub,
  type BaseAbilityStats,
  type EntityId,
  type Projectile,
  type Unit,
  type Vec2,
  type World,
} from '@gandaland/engine';
import { HOOK_ARENA_CONFIG, trackValue, type HookTrack } from './config.js';
import { damageEnemiesInRadius, enemiesNear, isRune } from './combat.js';
import { HOOK_MOD } from './mods.js';
import { rulesFor } from './rules.js';

export const HOOK_ID = 'hook';
export const HOOK_CAUSE = `ability:${HOOK_ID}`;
/** The status on whoever a hook is dragging. */
export const HOOKED_STATUS = 'hooked';
const HOOK_COLOR = 0xa8a29e;

/** Distance between the fire patches a burning hook leaves behind. */
const FIRE_SPACING = 80;
const FIRE_RADIUS = 46;
const FIRE_SECONDS = 2.5;
const THUNDER_ARC_RANGE = 320;
const THUNDER_EXTRA_TARGETS = 2;
const THUNDER_REVEAL = { radius: 350, seconds: 3 };
const DYNAMITE_RADIUS = 200;
/** What an empty hook runs into (a full one, dragging someone, runs into nothing). */
const EMPTY_HOOK_LAYERS = Layer.Unit | Layer.Obstacle | Layer.Projectile;

interface HookState {
  phase: 'out' | 'back';
  /** Distance flown so far on the way out. */
  traveled: number;
  range: number;
  speed: number;
  /** Distance left over from reaching a corner of the chain last tick, spent on the next leg. */
  carry: number;
  /** The unit it's dragging back (if any). */
  caught: EntityId | null;
  /** Fire damage per second it leaves behind on the way out (0: none). */
  fire: number;
  fireAt: number;
  /** Damage of the dynamite it carries (0: none). */
  dynamite: number;
}

const states = new WeakMap<Projectile, HookState>();
/** Who last caught each unit with an enemy hook, and when (for headshots). */
const lastCatch = new WeakMap<World, Map<EntityId, { ownerId: EntityId; at: number }>>();

/** The hook's speed, size, range or damage for a caster: level 1 plus their upgrades. */
export function hookStat(world: World, caster: Unit, track: HookTrack): number {
  const key = {
    speed: HOOK_MOD.speed,
    size: HOOK_MOD.size,
    range: HOOK_MOD.range,
    damage: HOOK_MOD.damage,
  }[track];
  return trackValue(HOOK_ARENA_CONFIG, track, 1) + world.mod(caster, key);
}

const isHook = (p: Projectile): boolean => p.abilityId === HOOK_ID && states.has(p);

/** A brute's hook while it's out (each can only have one). */
export function activeHook(world: World, owner: Unit): Projectile | undefined {
  for (const p of world.projectiles()) if (p.ownerId === owner.id && isHook(p)) return p;
  return undefined;
}

/** Can this hook still catch something: is it flying out, or coming back empty? */
export function hookCanCatch(p: Projectile): boolean {
  const st = states.get(p);
  return !!st && canCatch(st);
}

const canCatch = (st: HookState): boolean => st.phase === 'out' || st.caught === null;

/** The unit a hook is dragging, if any. */
export function hookedBy(world: World, unit: Unit): Projectile | undefined {
  for (const p of world.projectiles()) if (states.get(p)?.caught === unit.id) return p;
  return undefined;
}

/** Let go of a unit (it was thrown, or another hook took it). The hook comes back empty. */
export function releaseFromHooks(world: World, unit: Unit): void {
  for (const p of world.projectiles()) {
    const st = states.get(p);
    if (st?.caught === unit.id) st.caught = null;
  }
  world.removeStatus(unit, HOOKED_STATUS);
}

/**
 * Knock an enemy hook away (a shield): it comes back empty, or glances off if it already was
 * coming back. Returns false if it wasn't a hook that could catch anything.
 */
export function deflectHook(world: World, p: Projectile): boolean {
  const st = states.get(p);
  if (!st || !canCatch(st)) return false;
  world.emitEffect({ kind: 'hook-clang', pos: { ...p.pos } });
  if (st.phase === 'out') retract(p, st);
  return true;
}

/** Turn it around (or stop it where it caught something): it's reeled in from the next tick. */
function retract(p: Projectile, st: HookState): void {
  st.phase = 'back';
  st.carry = 0;
  p.collidesWith = Layer.None;
  p.vel = { x: 0, y: 0 };
}

/**
 * The hook: a chain flies out in a straight line, bouncing off rocks, barriers and the map's
 * edge, and is reeled back in the way it went. The first thing it touches comes back with it,
 * on the way out or (while it's empty) on the way back: an enemy takes damage on the catch
 * (more for every bounce, with the right items), an ally is pulled to safety, and a rune is
 * yours. Two enemy hooks catching the same target at once is a headshot: an instant kill.
 *
 * Its speed, size, range and damage come from the shop's upgrades (`HOOK_MOD`), not levels.
 */
export const hook = defineAbility<BaseAbilityStats>({
  id: HOOK_ID,
  name: 'Hook',
  description:
    'Throw a chained hook. It bounces off rocks and the map edge, and drags back whatever it catches, going out or coming back empty: enemies, allies or runes.',
  icon: '🪝',
  color: HOOK_COLOR,
  targeting: 'direction',
  cost: 0,
  upgradeCosts: [],
  levels: [{ cooldown: HOOK_ARENA_CONFIG.hook.cooldown }],
  canCast: ({ world, caster }) => !activeHook(world, caster),
  onCast({ world, caster, abilityId }, target) {
    if (target.kind !== 'direction') return;
    const speed =
      hookStat(world, caster, 'speed') * Math.max(0.1, 1 + world.mod(caster, HOOK_MOD.speedPct));
    const radius = hookStat(world, caster, 'size');
    const range = hookStat(world, caster, 'range');
    const dynamite = world.mod(caster, HOOK_MOD.dynamite);
    if (dynamite > 0) world.removeStatus(caster, RUNE_DYNAMITE_STATUS);
    const st: HookState = {
      phase: 'out',
      traveled: 0,
      range,
      speed,
      carry: 0,
      caught: null,
      fire: world.mod(caster, HOOK_MOD.fireTrail),
      fireAt: FIRE_SPACING / 2,
      dynamite,
    };
    const p = world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: dynamite > 0 ? 'hook-dynamite' : 'hook',
      pos: add(caster.pos, scale(target.dir, caster.radius + radius * 0.5)),
      vel: scale(target.dir, speed),
      radius,
      // A safety net: normally it comes back to its owner long before.
      lifetime: (2 * range) / speed + 10,
      hooks: {
        onUpdate: (w, self, dt) => update(w, self, st, dt),
        onHitUnit: (w, self, unit) => (canCatch(st) ? catchUnit(w, self, st, unit) : 'pass'),
        onHitObstacle(_w, self, _obstacle, contact) {
          if (st.phase !== 'out') return 'pass';
          self.trail ??= [];
          self.trail.push({ ...contact.point });
          return 'bounce';
        },
        onHitProjectile: () => 'pass',
        onExpire: (w) => letGo(w, st),
      },
    });
    p.trail = [];
    states.set(p, st);
    rulesFor(world).onHookThrown(caster);
  },
  describe: () => ['Upgrade its speed, size, range and damage in the shop (B)'],
});

/** Status id of a carried stick of dynamite (the Dynamite rune); the next hook uses it up. */
export const RUNE_DYNAMITE_STATUS = 'rune-dynamite';

function update(world: World, self: Projectile, st: HookState, dt: number): void {
  if (st.phase === 'out') {
    const remaining = st.range - st.traveled;
    if (remaining <= 0.5) {
      if (st.dynamite > 0) explode(world, self, st, self.pos);
      retract(self, st);
    } else {
      const step = Math.min(st.speed * dt, remaining);
      self.vel = scale(normalize(self.vel), step / dt);
      st.traveled += step;
      if (st.fire > 0 && st.traveled >= st.fireAt) {
        st.fireAt += FIRE_SPACING;
        dropFire(world, self, st.fire);
      }
      return;
    }
  }
  pullBack(world, self, st, dt);
}

/**
 * Reel the chain in along the way it went out (through every bounce), dragging the catch. It
 * moves one straight leg a tick (corner to corner, then to its owner) by setting its velocity,
 * so the world sweeps the way back like the way out: an empty hook catches whatever it runs
 * into, and a shield can knock it aside. Distance left over at a corner carries to the next
 * tick, so it comes back at its full speed.
 */
function pullBack(world: World, self: Projectile, st: HookState, dt: number): void {
  const owner = world.projectileOwner(self);
  if (!owner?.alive) {
    letGo(world, st);
    world.remove(self.id);
    return;
  }
  let caught = st.caught !== null ? world.getUnit(st.caught) : undefined;
  if (caught && !caught.alive) {
    st.caught = null;
    caught = undefined;
  }
  const trail = (self.trail ??= []);
  // Corners it reached last tick (not ones it was stopped short of by a catch or a shield).
  for (let c = trail.at(-1); c && distance(self.pos, c) < 0.01; c = trail.at(-1)) trail.pop();
  const stopAt = owner.radius + (caught ? caught.radius + 4 : 0);
  if (trail.length === 0 && distance(self.pos, owner.pos) - stopAt <= 0.5) {
    letGo(world, st);
    world.remove(self.id);
    return;
  }

  const budget = st.speed * HOOK_ARENA_CONFIG.hook.retractSpeedFactor * dt + st.carry;
  st.carry = 0;
  const corner = trail.at(-1);
  let end: Vec2;
  if (corner) {
    const d = distance(self.pos, corner);
    if (d <= budget) {
      end = { ...corner };
      st.carry = budget - d;
    } else {
      end = add(self.pos, scale(normalize(sub(corner, self.pos)), budget));
    }
  } else {
    const room = distance(self.pos, owner.pos) - stopAt;
    end = add(self.pos, scale(normalize(sub(owner.pos, self.pos)), Math.min(room, budget)));
  }
  self.vel = scale(sub(end, self.pos), 1 / dt);
  self.collidesWith = caught ? Layer.None : EMPTY_HOOK_LAYERS;

  if (caught) {
    // Nothing stops a full hook, so it ends the tick at `end`: the catch goes with it.
    const moved = distance(self.pos, end);
    caught.pos = { ...end };
    caught.moveTarget = null;
    caught.knockbackVel = { x: 0, y: 0 };
    const rend = world.mod(owner, HOOK_MOD.rend);
    if (rend > 0 && moved > 0 && world.isEnemy(owner, caught)) {
      world.dealDamage(caught, rend * moved, { source: owner, cause: HOOK_CAUSE });
    }
  }
}

/** The dragged unit is free again. */
function letGo(world: World, st: HookState): void {
  const caught = st.caught !== null ? world.getUnit(st.caught) : undefined;
  st.caught = null;
  if (caught && !hookedByOther(world, caught)) world.removeStatus(caught, HOOKED_STATUS);
}

function hookedByOther(world: World, unit: Unit): boolean {
  return hookedBy(world, unit) !== undefined;
}

function catchUnit(world: World, self: Projectile, st: HookState, unit: Unit): 'pass' | 'destroy' {
  const owner = world.projectileOwner(self);
  if (!owner) return 'destroy';
  const enemy = !isRune(unit) && world.isEnemy(owner, unit);
  // An ally the lobby's friendly fire says can't be pulled: fly on through.
  if (!isRune(unit) && !enemy && !world.canAffect(owner, unit, 'knockback')) return 'pass';
  retract(self, st);
  if (st.dynamite > 0) explode(world, self, st, unit.pos);
  if (isRune(unit)) {
    world.emitEffect({ kind: 'rune-taken', pos: { ...unit.pos } });
    rulesFor(world).collectRune(owner, unit);
    return 'pass';
  }
  if (enemy) {
    if (isHeadshot(world, owner, unit)) {
      world.emitEffect({ kind: 'headshot', pos: { ...unit.pos }, teamId: owner.teamId });
      releaseFromHooks(world, unit);
      world.dealDamage(unit, unit.hp, { source: owner, cause: HOOK_CAUSE });
      rulesFor(world).onHeadshot(owner, unit);
      return 'pass';
    }
    rememberCatch(world, owner, unit);
    hitEnemy(world, self, owner, unit);
    rulesFor(world).onHookHit(owner, unit);
  } else {
    // An ally: pulled to safety, out of any enemy hook.
    world.emitEffect({ kind: 'hook-catch', pos: { ...unit.pos }, teamId: owner.teamId });
  }
  if (!unit.alive) return 'pass';
  releaseFromHooks(world, unit);
  st.caught = unit.id;
  world.addStatus(unit, {
    id: HOOKED_STATUS,
    duration: 30, // until the hook lets go
    source: owner,
    tags: [STATUS_TAGS.rooted, STATUS_TAGS.flying],
    color: HOOK_COLOR,
    hooks: {
      // The hook is gone (the round was reset): don't stay stuck.
      onTick(w, u) {
        if (!hookedBy(w, u)) w.removeStatus(u, HOOKED_STATUS);
      },
    },
  });
  return 'pass';
}

/** Another enemy's hook has this unit, or caught it a moment ago. */
function isHeadshot(world: World, owner: Unit, unit: Unit): boolean {
  const other = hookedBy(world, unit);
  const otherOwner = other ? world.projectileOwner(other) : undefined;
  if (otherOwner && otherOwner.id !== owner.id && world.isEnemy(otherOwner, unit)) return true;
  const last = lastCatch.get(world)?.get(unit.id);
  return (
    !!last &&
    last.ownerId !== owner.id &&
    world.time - last.at <= HOOK_ARENA_CONFIG.hook.headshotWindowSeconds
  );
}

function rememberCatch(world: World, owner: Unit, unit: Unit): void {
  let map = lastCatch.get(world);
  if (!map) lastCatch.set(world, (map = new Map()));
  map.set(unit.id, { ownerId: owner.id, at: world.time });
}

/** A catch on an enemy: damage (with bounces and speed), lifesteal and lightning. */
function hitEnemy(world: World, self: Projectile, owner: Unit, unit: Unit): void {
  const damage =
    hookStat(world, owner, 'damage') +
    self.bounces * world.mod(owner, HOOK_MOD.damagePerBounce) +
    world.mod(owner, HOOK_MOD.speedDamage) * world.moveSpeed(owner);
  world.emitEffect({ kind: 'hook-catch', pos: { ...unit.pos }, teamId: owner.teamId });
  const dealt = world.dealDamage(unit, Math.round(damage), { source: owner, cause: HOOK_CAUSE });
  const lifesteal = world.mod(owner, HOOK_MOD.lifesteal);
  if (dealt > 0 && lifesteal > 0) world.heal(owner, dealt * lifesteal);
  const thunder = world.mod(owner, HOOK_MOD.thunder);
  if (thunder > 0) callThunder(world, owner, unit, thunder);
}

/** Lightning strikes the catch and arcs to the nearest other enemies, lighting the area up. */
function callThunder(world: World, owner: Unit, unit: Unit, damage: number): void {
  const others = enemiesNear(world, owner, unit.pos, THUNDER_ARC_RANGE)
    .filter((u) => u.id !== unit.id)
    .slice(0, THUNDER_EXTRA_TARGETS);
  world.emitEffect({ kind: 'thunder', pos: { ...unit.pos }, teamId: owner.teamId });
  world.dealDamage(unit, damage, { source: owner, cause: 'rune:thunder' });
  for (const other of others) {
    world.emitEffect({
      kind: 'thunder',
      pos: { ...unit.pos },
      to: { ...other.pos },
      teamId: owner.teamId,
    });
    world.dealDamage(other, damage, { source: owner, cause: 'rune:thunder' });
  }
  world.spawnZone({
    owner,
    pos: { ...unit.pos },
    radius: THUNDER_REVEAL.radius,
    lifetime: THUNDER_REVEAL.seconds,
    renderKey: 'reveal',
    sight: THUNDER_REVEAL.radius,
  });
}

function explode(world: World, self: Projectile, st: HookState, at: Vec2): void {
  const owner = world.projectileOwner(self);
  const damage = st.dynamite;
  st.dynamite = 0;
  self.renderKey = 'hook';
  world.emitEffect({ kind: 'dynamite', pos: { ...at }, radius: DYNAMITE_RADIUS });
  if (owner) damageEnemiesInRadius(world, owner, at, DYNAMITE_RADIUS, damage, 'rune:dynamite');
}

/** A patch of fire under the hook that burns enemies standing in it. */
function dropFire(world: World, self: Projectile, dps: number): void {
  const owner = world.projectileOwner(self);
  if (!owner) return;
  world.spawnZone({
    owner,
    pos: { ...self.pos },
    radius: FIRE_RADIUS,
    lifetime: FIRE_SECONDS,
    renderKey: 'fire',
    hooks: {
      onTick(w, zone, dt) {
        const source = w.getUnit(owner.id);
        if (source) damageEnemiesInRadius(w, source, zone.pos, zone.radius, dps * dt, 'rune:fire');
      },
    },
  });
}

/** The hook a brute would throw right now (for bots and aim previews). */
export function hookReach(
  world: World,
  caster: Unit,
): { speed: number; range: number; radius: number } {
  return {
    speed:
      hookStat(world, caster, 'speed') * Math.max(0.1, 1 + world.mod(caster, HOOK_MOD.speedPct)),
    range: hookStat(world, caster, 'range'),
    radius: hookStat(world, caster, 'size'),
  };
}
