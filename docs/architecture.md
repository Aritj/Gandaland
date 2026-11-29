# Architecture

## Layers

| Package      | Knows about                               | Must not know about           |
| ------------ | ----------------------------------------- | ----------------------------- |
| `engine`     | units, physics, terrain, teams, protocol  | any game mode, DOM, Node      |
| `client-kit` | engine, PixiJS, DOM                       | any game mode                 |
| `modes/<id>` | engine (+ client-kit in its client entry) | other modes, server internals |
| `server`     | engine, mode registry                     | rendering                     |
| `client`     | everything, via registries                |                               |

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

## Networking

All of it is in `engine/src/net/` (pure logic, unit-tested), the server's `MatchRunner`, and the
client's `OnlineGame`.

- **Protocol** (`protocol.ts`): one file. Client messages are Zod-validated discriminated
  unions, size-capped at 4 KB. Server messages are typed. Mode-specific messages use the
  `modeMessage { modeId, name, payload }` envelope, so modes never touch the core protocol.
- **Authority**: the server runs the simulation at a fixed 30 Hz. Clients send only inputs.
  The server validates them (schema, rate limit, alive state) and applies them to the unit
  the player controls.
- **Inputs**: the client sends `input { seq, cmd? }` once per client tick, whether or not there
  is a command. The server applies exactly one per tick (two if a backlog builds) and echoes
  the last applied `seq` as `ack` in each snapshot. That makes the server's state comparable
  1:1 with the client's prediction history.
- **Snapshots**: per player, every tick by default: all entities (rounded numbers), terrain
  only when it changed for that player, gameplay events (damage, deaths), and the mode's
  per-player state. Per-player visibility filtering (invisibility) hooks into the runner's
  snapshot step.
- **Prediction** (`prediction.ts`): the local wizard is simulated with the same engine code in
  a private world that holds only static geometry. On each snapshot, if `history[ack]` differs
  from the server (knockback, bumping into other players), the client adopts the server state
  and replays the unacknowledged inputs. The visual jump is smoothed out over ~100 ms.
- **Interpolation** (`interpolation.ts`): other entities render about 100 ms in the past,
  blended between the two snapshots around a smoothed estimate of the server tick. Teleports
  and respawns snap instead of sliding.
- **Physics config** travels in `match.start`, so prediction always matches the server's
  mode-specific settings. The map JSON travels too, so clients can play maps they don't have
  bundled.
