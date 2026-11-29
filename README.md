# Gandaland

A self-hostable, browser-based platform for real-time multiplayer arena games: top-down,
ability-based game modes in the spirit of classic RTS-engine custom maps. Create a
password-protected lobby, pick a game mode and its settings (FFA or teams), and play with friends.

The first mode is **Lava Arena**: wizards on a shrinking platform surrounded by lava. Knock your
enemies into the lava and be the last one standing.

> **Status: milestone 1 of 8.** The engine runs locally in the browser with one wizard, target
> dummies, lava, knockback and a shrinking platform. Multiplayer, lobbies and spells are next.
> See [Roadmap](#roadmap).

## Quick start

Requires Node.js ≥ 22 and pnpm 10 (`npm install -g pnpm`).

```sh
pnpm install
pnpm dev          # client on http://localhost:5173
```

Controls in the milestone-1 playground: **right-click** to move, **S** to stop, **K** debug shove,
**P** debug shrink, **M** next map, **F3** debug overlay. Add `?map=pillars` to the URL to pick
a map.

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
  modes/lava-arena/    the Lava Arena mode: config, maps (JSON), rules
docs/                  architecture notes, guides, map JSON schema
```

More detail: [docs/architecture.md](docs/architecture.md).

## Custom maps

Maps are plain JSON files validated against a schema, with no code in them. To contribute one,
open a pull request. See [docs/adding-a-map.md](docs/adding-a-map.md).

## Roadmap

1. ✅ Monorepo skeleton; engine with units, movement, lava hazard; local single-player render
2. Server-authoritative multiplayer (inputs → snapshots, interpolation, prediction)
3. Mode registry + lobby system (password, mode selection, generated settings form, teams, chat);
   sandbox mode
4. Lava Arena core: starting spells, knockback, death, rounds, shrinking platform, FFA
5. Teams: assignment, friendly fire options, team win conditions and scoring
6. Economy: gold, shop, upgrades, match end
7. Shop spells, one file each
8. Polish: effects, HUD, spectator, reconnect, bots, Docker, hosting guide

## License

[MIT](LICENSE)
