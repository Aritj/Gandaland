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
- **Events**: `damage`, `knockback`, `death`, `cast` and `effect`. Scoring, gold, sounds and
  effects subscribe to them.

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
- **Snapshots**: per player, every tick by default: the entities that player's team may see
  (rounded numbers; invisible enemies are left out), terrain only when it changed for that
  player, gameplay events (damage, deaths), and the mode's per-player state.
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

## Game modes and lobbies

- **Mode definition** (`engine/src/mode/game-mode.ts`): `GameModeDefinition<S>` (id, name,
  player limits, settings, `teamConfig(settings)`, `formatLabel(settings)`) is shared by both
  sides. `ServerGameMode` adds `createMatch(ctx, settings)`, and `ClientGameMode` (in
  `client-kit`) adds renderers, control hints and HUD/keys. Each mode package exports `.`,
  `./server` and `./client`; the registries live in `server/src/modes.ts` and
  `client/src/modes.ts`.
- **Settings** (`engine/src/mode/settings.ts`): `defineSettings({ field: field.int(...) })` gives
  the Zod schema (server validation with defaults), the settings type, and the field metadata
  the lobby UI renders its form from, including `visibleIf` and cross-field `validate`.
- **Lobbies** (`server/src/lobby/`): `LobbyManager` handles create and join (bcrypt-hashed
  passwords, never sent to clients), max lobbies, and pushing the lobby list to players on the
  landing page. `Lobby` handles members, host rules (settings, kick, move, shuffle/balance,
  transfer, start, end), team capacity, ready-up, palette colors, chat (all/team, sanitized,
  history) and the match lifecycle. Pure team helpers live in `teams.ts`.
- **Reconnecting**: a `PlayerSession` outlives its WebSocket. When a connection drops, the
  player is marked away (their unit stops; the lobby shows "reconnecting…") for
  `RECONNECT_GRACE_SECONDS`. The client keeps the `resumeToken` from `welcome` per browser tab
  and sends it in its next `hello`; the server then reattaches the session and resends the
  lobby, chat history and `match.start`. A resume also takes over a stale connection.
- **Bots**: lobby members without a connection. The match runner calls the mode's
  `BotBrain.think` each tick and applies its command like a player's input.
- **Match lifecycle**: on start, the lobby builds a `MatchContext` (players with teams and
  colors; in FFA every player gets a `p:<id>` team), calls `mode.createMatch`, and runs it in a
  `MatchRunner`. When the controller reports `result()` (or the host ends it), everyone gets
  `match.end` and returns to the lobby with the same teams.
- **Client** (`client/src/`): `GameClient` owns the connection and app state as Preact signals.
  The UI (`ui/`) renders from those signals, and `OnlineGame` is the Pixi in-match view for any
  mode.

## Abilities, projectiles and match flow

- **Abilities** (`engine/src/abilities/`): `defineAbility({ targeting, levels, onCast, ... })`
  with per-level stats and validated cost tables. `world.abilities` (the `AbilitySystem`) owns
  casting: it checks alive, frozen, slot, cooldown, target and range, resolves cursor points into
  directions or clamped points, turns the caster, then calls `onCast`. Units hold
  `abilities[slot] = { abilityId, level, readyAt }`. The runner sends cast commands straight to
  the ability system, so modes don't route casts.
- **Projectiles**: entities with composable hooks (`onUpdate`, `onHitUnit`, `onHitObstacle`,
  `onHitProjectile`, `onExpire`). Hits are swept, against units and obstacles and also between
  projectiles (in relative motion), so fast shots never tunnel. Owner immunity and
  friendly-fire collision rules live in the engine.
- **Effects**: `world.emitEffect({ kind, pos, ... })` is a visual-only event forwarded in
  snapshots. Clients draw it with whatever renderer the mode registered for that kind.
- **Status effects, zones and links**: timed objects with hooks. Statuses sit on units (tick
  before movement, end on expiry, death, respawn or cast) and can intercept projectiles. Zones
  are areas on the ground; links join two entities and break when either end goes. Each step:
  statuses → zones → links → movement → collisions → projectiles → hazards → expiry.
- **Visibility**: `snapshotEntities(world, { teamId })` leaves out enemies with the `hidden`
  status tag, and links attached to them. The runner builds one list per team, so an invisible
  wizard's position never reaches enemy clients.
- **Kill credit**: the last enemy hit within the credit window gets the kill. So does the
  attacker who knocked the victim off safe ground, if the victim never made it back, however
  long the swim. Each remembered hit keeps its cause, so a death event says both what
  finished the victim (`cause`, e.g. `hazard:lava`) and what the killer last hit them with
  (`killerCause`, e.g. `ability:fireball`): that's how the kill announcer can say "Alice killed
  Bob by knockback into lava with 🔥 Fireball!".
- **Match flow**: `PhaseMachine` runs timed and open-ended phases with enter/tick/exit hooks.
  `unit.frozen` stops walking and casting (countdowns, round ends) and is part of the predicted
  state.
- **Client**: the generic ability bar (cooldown sweep, pips, tooltips), aiming (key → aim
  line with range circle → left-click, optional quick cast) and the effect layer live in
  `client-kit` and `OnlineGame`. A mode's `attach()` returns a `ModeHud` that receives the mode
  state from each snapshot.

## Economy and shops

- **Shop pricing** (`engine/src/abilities/shop.ts`): `shopOffer(ability, loadout, gold,
maxSlots)` says what buying an ability would do: buy into the first free slot, upgrade to the
  next level, or nothing (max level, no free slot), with the price and whether it's affordable.
  The server validates purchases with it and the client labels its buttons with it, so they
  always agree. `world.abilities.grant` / `upgrade` apply the result.
- **Gold is the mode's business.** Lava Arena keeps a wallet per player, pays itemized income at
  each round end (`config.economy`), and opens a timed `shop` phase between rounds. Purchases are
  mode messages (`shop.buy { ability, toLevel }`, `shop.ready { ready }`); `toLevel` makes a
  doubled click harmless. Each player's gold travels only in their own mode state.
