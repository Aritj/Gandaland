# Adding an ability

Abilities live one per file in their mode's package, e.g.
`packages/modes/lava-arena/src/spells/fireball.ts`. A typical ability is 30–60 lines: a stats
table per level and an `onCast` that uses engine helpers.

## 1. Write the file

```ts
import { add, defineAbility, normalize, scale, type BaseAbilityStats } from '@gandaland/engine';

export interface FireballStats extends BaseAbilityStats {
  damage: number;
  knockback: number;
  speed: number;
  range: number;
  radius: number;
}

export const fireball = defineAbility<FireballStats>({
  id: 'fireball',
  name: 'Fireball',
  description: 'Hurl a ball of fire that explodes on the first thing it touches.',
  icon: '🔥', // emoji/letters until real icons exist
  color: 0xf97316, // ability bar border and aim line
  targeting: 'direction', // 'direction' | 'point' | 'unit' | 'self'
  // targetsObstacles: true, // 'unit' only: boulders and pillars can be clicked too (Tether)
  cost: 0, // shop price for level 1 (0: everyone starts with it)
  upgradeCosts: [6, 8, 10, 12], // to level 2, 3, 4, 5
  levels: [
    { cooldown: 1.6, damage: 9, knockback: 560, speed: 720, range: 500, radius: 11 },
    // ...one entry per level
  ],
  onCast({ world, caster, abilityId, cause }, target, s) {
    if (target.kind !== 'direction') return;
    world.spawnProjectile({
      owner: caster,
      abilityId,
      renderKey: 'fireball', // the client draws it with this render component
      pos: add(caster.pos, scale(target.dir, caster.radius + s.radius + 2)),
      vel: scale(target.dir, s.speed),
      radius: s.radius,
      lifetime: s.range / s.speed,
      hooks: {
        onHitUnit(w, self, unit) {
          const source = w.projectileOwner(self) ?? self;
          w.dealDamage(unit, s.damage, { source, cause });
          w.applyKnockback(unit, scale(normalize(self.vel), s.knockback), { source, cause });
          w.emitEffect({ kind: 'explosion', pos: self.pos, radius: 36 });
          return 'destroy';
        },
      },
    });
  },
  describe: (s) => [`Damage ${s.damage}`, `Knockback ${s.knockback}`], // tooltip lines
});
```

### What the engine already does for you

- **Validation**: the ability system checks alive, frozen, owned slot, cooldown, target and
  range before `onCast` runs. Point targets are clamped to `range`, a cursor point becomes a
  direction for `'direction'` abilities, and the caster turns to face the target.
- **Teams and friendly fire**: never check teams yourself. `dealDamage` and `applyKnockback`
  apply the lobby's friendly-fire policy. Projectiles only collide with allies when the
  policy says spells collide, and never with their owner.
- **Kill credit**: pass the caster (the projectile's owner) as `source`, and lava deaths after
  your knockback count as your kill.
- **Projectiles**: swept collisions, so fast shots don't tunnel through targets. The default
  hook behavior is "destroy on contact" for units, obstacles and other projectiles. Return
  `'pass'` from a hook to keep flying (each unit is only hit once). Other hooks:
  `onHitObstacle`, `onHitProjectile`, `onUpdate` (homing, curving) and `onExpire`.

### Useful helpers on `world`

`spawnProjectile`, `projectileOwner`, `dealDamage`, `applyKnockback`, `creditHit` (kill
credit for effects that are neither damage nor knockback, e.g. Swap), `teleport`,
`unitsInRadius`, `traceLine` (instant lines like Lightning), `isEnemy` / `isAlly` /
`canAffect`, `isHidden`, `emitEffect`, `rng`, `time`, `terrain`.

### Building blocks beyond projectiles

Every one of these takes hooks, so the behavior stays in your ability's file.

| Building block     | API                                                                                                                       | Examples                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Status effects** | `world.addStatus(unit, { id, duration, tags?, breaksOnCast?, hooks })`; hooks `onTick`, `onRemove`, `interceptProjectile` | Spell Shield, Invisibility, Thrust (dash) |
| **Zones**          | `world.spawnZone({ owner, pos, radius, lifetime, renderKey, hooks })`; hooks `onTick`, `onExpire`                         | Meteor (warning marker), Gravity Well     |
| **Links**          | `world.spawnLink({ owner, a, b, lifetime, renderKey, hooks })`; hooks `onTick`, `onExpire`, `onBreak`                     | Tether                                    |

- Re-adding a status with the same `id` replaces it. Statuses end on death and respawn.
- The `hidden` tag (`STATUS_TAGS.hidden`) is understood by the engine: the server doesn't
  send the unit to enemies at all, allies see it faded, and enemy unit-targeting and Homing Orb
  ignore it. With `breaksOnCast: true` the status ends as soon as the unit casts anything.
- `interceptProjectile` returning true skips the projectile's own `onHitUnit` (Spell Shield
  reflects it by flipping its velocity and taking ownership).
- Links break by themselves when either end dies or disappears. Zones, links and projectiles
  are cleared between Lava Arena rounds.

All thirteen Lava Arena spells in `packages/modes/lava-arena/src/spells/` are worked examples.

## 2. Register it

Add it to the mode's ability registry, e.g. `LAVA_SPELLS` in `spells/index.ts`. In Lava Arena
every spell in that registry is for sale in the shop between rounds: `cost` buys level 1 and
`upgradeCosts` buy each level after that. The shop card shows `describe(stats)` for the next
level, with changed values highlighted, so keep each line as `Label value` (e.g.
`Range 580`). To give a spell to everyone at the start instead, add it to `STARTING_LOADOUT`.

Price with the economy in mind (`config.economy`): a round pays 10 gold to everyone, plus
2 per opponent outlasted, 3 for the last one standing and 4 per kill.

## 3. Make it look good (client)

In the mode's client entry:

- `registerRenderers`: a `RenderComponent` for each new `renderKey` (e.g. the fireball's glowing
  core and trail). Zones and links are entities too: set `root.zIndex` below 0 to draw them
  under units, and use `ctx.entity(id)` to find both ends of a link. Status visuals (the
  shield bubble) go in the mode's unit renderer (`wizardRenderer`), which sees each unit's
  `statuses`.
- `registerEffects`: an `EffectRenderer` for each effect `kind` you emit (`duration` plus a
  `draw(g, effect, t)` that is called every frame with t from 0 to 1).

See `packages/modes/lava-arena/src/client/visuals.ts`.

## 4. Test it

Add a test next to the existing ones (`packages/modes/lava-arena/src/spells/spells.test.ts`):
build an arena world, grant the ability, cast it, step the world, and assert on HP, knockback,
position and effects. To try it by hand, start a **Sandbox** match: its panel adds any spell,
changes its level, turns cooldowns off and places dummies.
