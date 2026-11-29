# Gandaland

A self-hostable, browser-based platform for real-time multiplayer arena games: top-down,
ability-based game modes in the spirit of classic RTS-engine custom maps. Create a
password-protected lobby, pick a game mode and its settings (FFA or teams), and play with friends.

The first mode is **Lava Arena**: wizards on a shrinking platform surrounded by lava. Knock your
enemies into the lava and be the last one standing.

> **Status: milestone 6 of 8.** Lava Arena is playable: lobbies, rounds with a shrinking
> platform, scoring, and gold after every round to spend in a shop of ten spells between
> rounds. The Sandbox is a spell test bench. Next: polish (effects, HUD, spectating,
> reconnects, bots, Docker). See [Roadmap](#roadmap).

## Quick start

Requires Node.js ≥ 22 and pnpm 10 (`npm install -g pnpm`).

```sh
pnpm install
pnpm dev          # game server on :3000 + client with hot reload on http://localhost:5173
```

On Windows with PowerShell's default script policy, use `pnpm.cmd` instead of `pnpm`.

Open http://localhost:5173, pick a name, create a lobby and share its invite link
(`/lobby/<code>`). To play against yourself, open a second browser profile or a private window:
tabs share the remembered name.

In a match: **right-click** to move, **Q W E R D F** to aim a spell then **left-click** to cast
(tick "quick cast" in the help panel to cast instantly at the cursor), **Esc** or right-click to
cancel aiming, **S** to stop, hold **Tab** for the scoreboard, **F3** for network stats.

Lava Arena scoring per round: 1 point per team you outlast, +1 for the last team standing, and
+1 per kill. Knocking someone into the lava counts as your kill.

Everyone starts with a short-range Fireball (Q), Blink (W) and Shockwave (E, a quick,
short-range blast with heavy knockback). After each round you get gold (10 for everyone,
+2 per opponent you outlasted, +3 for the last one standing, +4 per kill) and a 20-second shop
to upgrade your spells or buy new ones into your free slots (R, D, F). The shop ends early
once everyone clicks Ready. Shop time and gold per round are lobby settings.

| Shop spell   | What it does                                                             |
| ------------ | ------------------------------------------------------------------------ |
| Homing Orb   | Slow orb that curves toward the nearest enemy it can see                 |
| Boomerang    | Flies out and comes back, hitting enemies both ways                      |
| Lightning    | Instant bolt that strikes the first enemy in a line                      |
| Thrust       | Dash forward; ram an enemy to knock them back hard                       |
| Swap         | Bolt that makes you trade places with whoever it hits                    |
| Tether       | Hook that ties you to an enemy with an elastic rope pulling you together |
| Meteor       | Lands on a spot after a short warning, hurling everyone under it outward |
| Gravity Well | Vortex that drags enemies toward its center for a few seconds            |
| Spell Shield | Briefly reflects enemy projectiles back, as yours                        |
| Invisibility | Vanish from enemy view (their clients get no position) until you cast    |

**Sandbox** is the test bench: an open meadow with no lava where a panel lets you add any spell,
level it up or down, turn cooldowns off, and place or remove practice dummies.

## Running it for real (one process, one port)

```sh
pnpm build
pnpm start        # serves the client and the game on http://localhost:3000
```

Configuration comes from environment variables or a `.env` file in the repo root. Copy
[.env.example](.env.example) to get started: port, optional server password, tick rate, limits.
Docker and a guide for hosting for friends (Tailscale, Cloudflare Tunnel, port forwarding)
arrive in milestone 8.

Other scripts:

| Command            | What it does                           |
| ------------------ | -------------------------------------- |
| `pnpm test`        | Unit tests (Vitest)                    |
| `pnpm typecheck`   | Strict TypeScript across all packages  |
| `pnpm lint`        | ESLint                                 |
| `pnpm format`      | Prettier                               |
| `pnpm check`       | typecheck + lint + test (what CI runs) |
| `pnpm maps:schema` | Regenerate `docs/map.schema.json`      |

## Repository layout

```
packages/
  engine/              generic simulation: units, physics, terrain, teams, events (no DOM/Node)
  client-kit/          rendering + HUD building blocks shared by the client and mode clients
  client/              the browser app (Vite + PixiJS)
  server/              Fastify + WebSocket server: runs matches, serves the built client
  modes/lava-arena/    the Lava Arena mode: config, maps (JSON), rules
  modes/sandbox/       a minimal second mode: open meadow, practice dummies
docs/                  architecture notes, guides, map JSON schema
```

More detail: [docs/architecture.md](docs/architecture.md).

## Adding an ability

One file per ability, usually 30–60 lines. See [docs/adding-an-ability.md](docs/adding-an-ability.md).

## Adding a game mode

Modes are self-contained packages. One settings declaration generates the lobby form and the
server validation. See [docs/adding-a-game-mode.md](docs/adding-a-game-mode.md).

## Custom maps

Maps are plain JSON files validated against a schema, with no code in them. To contribute one,
open a pull request. See [docs/adding-a-map.md](docs/adding-a-map.md).

## Roadmap

1. ✅ Monorepo skeleton; engine with units, movement, lava hazard; local single-player render
2. ✅ Server-authoritative multiplayer (inputs → snapshots, interpolation, prediction)
3. ✅ Mode registry + lobby system (password, mode selection, generated settings form, teams,
   chat); sandbox mode
4. ✅ Lava Arena core: starting spells, knockback, death, rounds, shrinking platform, FFA
5. ✅ Economy: gold after each round, a timed shop between rounds, buying and upgrading spells
6. ✅ Shop spells, one file each (status effects, zones, links, invisibility); sandbox test
   bench
7. Polish: effects, HUD, spectator, reconnect, bots, Docker, hosting guide
8. Teams polish, once free-for-all feels right: in-game team chat, ally visuals, gold sharing
   (team lobbies, friendly fire and team scoring already work)

## License

[MIT](LICENSE)
