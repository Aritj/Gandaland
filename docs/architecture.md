# Architecture

## Layers

| Package                | Knows about                               | Must not know about           |
| ---------------------- | ----------------------------------------- | ----------------------------- |
| `engine`               | units, physics, terrain, teams            | any game mode, DOM, Node      |
| `client-kit`           | engine, PixiJS, DOM                       | any game mode                 |
| `modes/<id>`           | engine (+ client-kit in its client entry) | other modes, server internals |
| `server` (milestone 2) | engine, mode registry                     | rendering                     |
| `client`               | everything, via registries                |                               |

Adding a mode is a new folder under `packages/modes/` plus one line in each registry. The engine
and other modes are not touched.

## Engine concepts

- **World**: owns entities, terrain, teams and an event bus, and advances in fixed `step(dt)`
  ticks (30 Hz). Order per tick: motion → collisions → terrain hazards.
- **Units**: position, HP, move speed, mass, walking velocity, and a separate knockback
  velocity that decays exponentially with friction. Knockback distance is tick-rate independent
  (exact integration). Strong knockback temporarily reduces walking control.
- **Collisions**: circle vs circle, with mass-weighted separation and knockback momentum
  transfer, so a wizard knocked into another shoves it along. Units are also pushed out of
  obstacles, impassable terrain and the world bounds. Collision layers are bitmasks.
- **Terrain**: a mutable runtime copy of the map's regions. `sample(point)` returns the
  topmost region's terrain type (damage per second, impassable, speed multiplier...). Modes can
  reshape regions at runtime (the shrinking platform), and `version` tells renderers to redraw.
- **Teams**: `isAlly` / `isEnemy` / `canAffect(source, target, effect)`. FFA is one team per
  player. The friendly-fire policy (`collide` / `damage` / `knockback`) is enforced inside
  `dealDamage` and `applyKnockback`, so abilities never check it themselves.
- **Kill credit**: units remember recent enemy attackers. A lava death within the credit
  window counts as a kill for the last attacker, and earlier attackers get assists.
- **Events**: `damage`, `knockback`, `death` (more come with abilities). Scoring, gold,
  sounds and effects subscribe to them.

## Maps

Maps are JSON data validated by a Zod schema (`engine/src/map/map-schema.ts`) with hard size
limits. That makes them safe to accept from untrusted sources. Modes add their own requirements
on top; Lava Arena, for example, needs a `lava` terrain and a circular `platform` region. See
[adding-a-map.md](adding-a-map.md).

## Client rendering

Simulation and rendering are separate. Every entity has a `renderKey`. The `RenderRegistry` maps
keys to `RenderComponent`s, which create per-entity views, and modes register their own keys.
`EntityLayer` interpolates between the previous and current tick for smooth motion at any frame
rate. `TerrainRenderer` draws any map from its data.
