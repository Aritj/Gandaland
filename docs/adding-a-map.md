# Adding a map

Maps are **pure JSON**: shapes, terrain types and spawn points, with no code. Every map is
validated against one schema, so a broken map fails with a readable error instead of breaking
the game.

## 1. Create the file

Copy an existing map, e.g. `packages/modes/lava-arena/maps/classic.json`, to a new file named
after your map's `id` (`my-map.json`). Keep the `$schema` line: VS Code then autocompletes and
validates the file as you type.

```jsonc
{
  "$schema": "../../../../docs/map.schema.json",
  "formatVersion": 1,
  "id": "my-map", // lowercase, digits, dashes; must match the file name
  "name": "My Map",
  "author": "your-name",
  "modes": ["lava-arena"],
  "size": { "width": 1600, "height": 1600 }, // world bounds, units can't leave
  "terrain": {
    "lava": { "damagePerSecond": 14, "color": "#c2410c", "emissive": true },
    "ground": { "color": "#3f3431", "outline": "#ffb347" },
  },
  "background": "lava", // terrain wherever no region is
  "regions": [
    // painted in order; later regions win where they overlap
    {
      "id": "platform",
      "terrain": "ground",
      "shape": { "type": "circle", "center": { "x": 800, "y": 800 }, "radius": 520 },
    },
  ],
  "obstacles": [{ "center": { "x": 800, "y": 600 }, "radius": 40 }],
  "spawns": { "type": "ring", "center": { "x": 800, "y": 800 }, "radius": 380 },
}
```

### Building blocks

- **Shapes**: `circle` (center, radius), `rect` (center, width, height; axis-aligned), and
  `polygon` (3–64 points).
- **Terrain types**: `damagePerSecond`, `impassable` (walls, rivers), `blocksProjectiles`,
  `speedMultiplier` (mud/ice), plus look: `color`, `outline`, `emissive` (glowing/animated).
- **Obstacles**: circles that block units and/or projectiles. Give one an `hp` (e.g. `200`) to
  make it a breakable boulder: spells wear it down and it shatters at 0.
- **Spawns**: `ring` spreads teams evenly around a circle with teammates grouped, which works for
  any number of teams. `fixed` hand-places points per team count. Spawn points that land in lava
  or on an obstacle are moved to the nearest safe spot.

Lava Arena maps additionally need a `lava` terrain type and a **circular** region with
`"id": "platform"`. When the arena shrinks, every region (platform, lakes, islands, bridges)
scales toward the platform's center. Lava regions on top of the platform make lakes and moats,
and a later ground region inside a moat makes an island. The lava damage value in the file is
overridden by the mode's balance config.

Lava Arena also has a **Random** map (the default): `src/map-gen.ts` builds a new symmetric
layout every round from those same pieces (moats, islands, bridges, lakes, boulders). Tweaking
the generator is another way to add variety.

## 2. Register it

Import the file and add it to the list in the mode's `src/maps.ts` (for Lava Arena, `LAVA_MAPS`).

## 3. Test and preview

```sh
pnpm test                      # validates every map file and its spawn layouts
pnpm dev                       # then open http://localhost:5173/?map=my-map
```

## 4. Open a pull request

CI runs the same checks. Screenshots in the PR description are appreciated.

> Uploading maps to a running server isn't built yet. Because maps are pure data checked by
> the same schema, it can be added later without changing the format.
