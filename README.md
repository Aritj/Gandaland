# Gandaland

A self-hostable, browser-based platform for real-time multiplayer arena games: top-down,
ability-based game modes in the spirit of classic RTS-engine custom maps. Create a
password-protected lobby, pick a game mode and its settings (FFA or teams), and play with friends.

Two modes so far:

- **Lava Arena**: wizards on a shrinking platform surrounded by lava. Knock your enemies into
  the lava and be the last one standing. Optional fog of war.
- **Hook Arena**: two teams on opposite banks of a river nobody can cross on foot. Throw chained
  hooks that bounce off the rocks, drag enemies across, and be the first team to the kill goal.
  Hook upgrades, items, runes drifting down the river, wards and fog of war.

> **Status: milestone 7 of 8.** Lava Arena is playable with friends or bots: rounds with a
> shrinking platform, gold and a shop of ten spells between rounds, reconnecting after a
> dropped connection, and Docker plus a hosting guide. The Sandbox is a spell test bench. Next:
> team play polish. See [Roadmap](#roadmap).

## Quick start

Requires Node.js ≥ 22 and pnpm 10 (`npm install -g pnpm`).

```sh
pnpm install
pnpm dev          # game server on :3000 + client with hot reload on http://localhost:5173
```

On Windows with PowerShell's default script policy, use `pnpm.cmd` instead of `pnpm`.

Open http://localhost:5173, pick a name, create a lobby and share its invite link
(`/lobby/<code>`). No one to play with? The host can add **bots** (`+ Bot` in the lobby) and
pick their difficulty (Easy / Normal / Hard: reaction time, aim, and how often they save
themselves).

In a match: **right-click** to move, **Q W E R D F** to aim a spell then **left-click** to cast
(tick "quick cast" in the help panel to cast instantly at the cursor), **Esc** or right-click to
cancel aiming, **S** to stop, hold **Tab** for the scoreboard, **F3** for network stats. Rebind
the spell keys under **Controls** (in the lobby, or in the help panel during a match).

If your connection drops or you reload the page, you're put back into your lobby and match
automatically (the server holds your place for 30 seconds).

Every kill is announced ("Alice killed Bob using 🔥 Fireball", "Alice killed Bob by knockback
into lava!") and kept in a scrollable kill feed, stamped with the match time. On top of that come
callouts: First Blood for the first kill of the match; multi-kills, where each kill comes
within 20 seconds of the last (Double Kill, Triple Kill, and Ownage for 5+ such kills by a
team, or a solo player, without one of them dying); and kill streaks that carry over between
rounds and end only when you die (Killing Spree at 3, then Dominating, Mega Kill, Unstoppable,
Wicked Sick, Monster Kill, Godlike, and Holy Shit at 10+). The server keeps the count, so a
page reload doesn't lose it. Spells, explosions and deaths have synthesized sound effects. The
announcer voice needs a sound pack you supply yourself, in `packages/client/public/sounds/`
(see the README there; the clips aren't in the repo). Set the volumes under **Controls**.

After each round a breakdown lists how much damage you did to whom, and how much each player
(and the lava) did to you, with a 💀 marking kills.

Lava Arena scoring per round: 1 point per team you outlast, +1 for the last team standing, and
+1 per kill. Knocking someone into the lava counts as your kill.

The default **Random** map builds a new symmetric arena every round: an outer ring, often a lava
moat around an inner island (with or without bridges), lava lakes, and breakable boulders
(200 HP; spells deal 4× damage to them). As the round goes on the whole layout shrinks toward
the middle, so rings get thinner and gaps tighter. Classic Caldera and Pillars of Ash are
fixed maps.

Everyone starts with a short-range Fireball (Q), Blink (W) and Shockwave (E, a quick,
short-range blast with heavy knockback). After each round you get gold (10 for everyone,
+2 per opponent you outlasted, +3 for the last one standing, +4 per kill) and a 20-second shop
to upgrade your spells or buy new ones into your free slots (R, D, F). The shop ends early
once everyone clicks Ready. Shop time and gold per round are lobby settings.

| Shop spell   | What it does                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Homing Orb   | Slow orb that curves toward the nearest enemy it can see                                                                 |
| Boomerang    | Flies out and comes back, hitting enemies both ways                                                                      |
| Lightning    | Instant bolt that strikes the first enemy in a line                                                                      |
| Thrust       | Dash forward; ram an enemy to knock them back hard                                                                       |
| Swap         | Click a player to trade places and momentum with them                                                                    |
| Tether       | Click a player to tie you together with an elastic rope that pulls you in, or a boulder or pillar to reel yourself to it |
| Meteor       | Lands on a spot after a short warning, hurling everyone under it outward                                                 |
| Gravity Well | Vortex that drags enemies toward its center for a few seconds                                                            |
| Spell Shield | Briefly reflects enemy projectiles back, as yours                                                                        |
| Invisibility | Vanish from enemy view (their clients get no position) until you cast                                                    |

**Sandbox** is the test bench: an open meadow with no lava where a panel lets you add any spell,
level it up or down, turn cooldowns off, and place or remove practice dummies.

## Running it for real (one process, one port)

```sh
pnpm build
pnpm start        # serves the client and the game on http://localhost:3000
```

Or with Docker: `docker compose up -d --build`.

Configuration comes from environment variables or a `.env` file in the repo root. Copy
[.env.example](.env.example) to get started: port, optional server password, tick rate, limits.
To let friends in (same Wi-Fi, Tailscale, Cloudflare Tunnel, ngrok or port forwarding), see the
**[hosting guide](docs/hosting.md)**.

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
  modes/hook-arena/    the Hook Arena mode: the hook, runes, items, maps (JSON), rules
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
7. ✅ Polish: damage numbers, death bursts, screen shake, countdown bars, faster tooltips,
   reconnecting, bots, key rebinding, Docker, hosting guide
8. Teams polish, once free-for-all feels right: in-game team chat, ally visuals, gold sharing
   (team lobbies, friendly fire and team scoring already work)
9. ✅ Engine: items, modifiers, fog of war and wards, bouncing projectiles, root/stun/flying
   statuses; Hook Arena, the second full mode

## License

[MIT](LICENSE)
