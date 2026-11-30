import {
  Rng,
  containsPoint,
  parseMap,
  type MapDefinition,
  type ObstacleDefinition,
  type RegionDefinition,
  type Shape,
  type SpawnsDefinition,
  type Vec2,
} from '@gandaland/engine';
import { LAVA_ARENA_CONFIG, type LavaArenaConfig } from './config.js';
import { LAVA_ARENA_MODE_ID } from './maps.js';

/** The id of the "Random" map choice in the lobby. */
export const RANDOM_MAP_ID = 'random';

const SIZE = 1600;
const CENTER: Vec2 = { x: SIZE / 2, y: SIZE / 2 };

/** One generated arena: terrain regions (platform first), boulders and spawns. */
export interface LavaLayout {
  regions: RegionDefinition[];
  obstacles: ObstacleDefinition[];
  spawns: SpawnsDefinition;
  /** Rotational symmetry (the layout repeats every 360°/symmetry); 1 for hand-made maps. */
  symmetry?: number;
}

const circle = (center: Vec2, radius: number): Shape => ({ type: 'circle', center, radius });
const polar = (angle: number, dist: number): Vec2 => ({
  x: CENTER.x + Math.cos(angle) * dist,
  y: CENTER.y + Math.sin(angle) * dist,
});

/** A straight strip (bridge) from `from` to `to` distance along `angle`, `width` wide. */
function strip(angle: number, from: number, to: number, width: number): Shape {
  const side = { x: -Math.sin(angle) * (width / 2), y: Math.cos(angle) * (width / 2) };
  const a = polar(angle, from);
  const b = polar(angle, to);
  return {
    type: 'polygon',
    points: [
      { x: a.x + side.x, y: a.y + side.y },
      { x: b.x + side.x, y: b.y + side.y },
      { x: b.x - side.x, y: b.y - side.y },
      { x: a.x - side.x, y: a.y - side.y },
    ],
  };
}

/**
 * A random, rotationally symmetric arena: a round platform, often with a lava moat around an
 * inner island (with or without bridges), lava lakes in the outer ring or a pond in the
 * middle, and breakable boulders. The same seed always gives the same layout.
 */
export function generateLavaLayout(
  seed: number,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
): LavaLayout {
  const rng = new Rng(seed);
  const n = rng.pick([3, 4, 5, 6]); // symmetry
  const step = (Math.PI * 2) / n;
  const turn = rng.range(0, step);
  const R = rng.range(500, 560);
  const regions: RegionDefinition[] = [
    { id: config.platform.regionId, terrain: 'ground', shape: circle(CENTER, R) },
  ];
  const lava = (shape: Shape): void => void regions.push({ terrain: 'lava', shape });
  const ground = (shape: Shape): void => void regions.push({ terrain: 'ground', shape });

  // Inner edge of the outer ring (the moat's outer radius), if there's a moat.
  let ringInner = 0;
  if (rng.next() < 0.65) {
    // Moat and inner island: fight on the outer ring or the island.
    const moatOuter = R * rng.range(0.5, 0.6);
    const island = moatOuter - rng.range(70, 105);
    lava(circle(CENTER, moatOuter));
    ground(circle(CENTER, island));
    ringInner = moatOuter;
    if (rng.next() < 0.85) {
      // Bridges across the moat (every other spoke on 6-fold maps, sometimes).
      const count = n === 6 && rng.next() < 0.5 ? 3 : n;
      const width = rng.range(60, 95);
      for (let k = 0; k < count; k++) {
        // Their own terrain (no glowing outline), so they join the ring and island seamlessly.
        const shape = strip(turn + (k * Math.PI * 2) / count, island - 20, moatOuter + 20, width);
        regions.push({ terrain: 'bridge', shape });
      }
    }
    if (island > 150 && rng.next() < 0.4) lava(circle(CENTER, rng.range(45, island * 0.4)));
  } else if (rng.next() < 0.55) {
    // A lava pond in the middle: a ring-shaped arena.
    lava(circle(CENTER, R * rng.range(0.16, 0.26)));
  }

  if (rng.next() < 0.75) {
    // Lava lakes, between the bridges.
    const mid = ringInner > 0 ? (ringInner + R) / 2 : R * rng.range(0.45, 0.62);
    const size =
      ringInner > 0 ? (R - ringInner) * rng.range(0.22, 0.32) : R * rng.range(0.09, 0.14);
    for (let k = 0; k < n; k++) lava(circle(polar(turn + (k + 0.5) * step, mid), size));
  }

  // Boulders on solid ground, in symmetric sets.
  const solid = (p: Vec2, margin: number): boolean => {
    const at = (q: Vec2): string => {
      for (let i = regions.length - 1; i >= 0; i--) {
        const r = regions[i] as RegionDefinition;
        if (containsPoint(r.shape, q)) return r.terrain;
      }
      return 'lava';
    };
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      if (at({ x: p.x + Math.cos(a) * margin, y: p.y + Math.sin(a) * margin }) !== 'ground') {
        return false;
      }
    }
    return at(p) === 'ground';
  };
  const obstacles: ObstacleDefinition[] = [];
  const sets = rng.pick([0, 1, 1, 2]);
  for (let set = 0; set < sets; set++) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const radius = rng.range(24, 38);
      const dist = rng.range(R * 0.2, R - 70);
      const phase = rng.range(0, step);
      const spots = Array.from({ length: n }, (_, k) => polar(turn + k * step + phase, dist));
      const clear = spots.every(
        (p) =>
          solid(p, radius + 12) &&
          obstacles.every(
            (o) => Math.hypot(o.center.x - p.x, o.center.y - p.y) > o.radius + radius + 60,
          ),
      );
      if (!clear) continue;
      for (const p of spots) {
        obstacles.push({
          center: p,
          radius,
          hp: config.boulders.hp,
          blocksUnits: true,
          blocksProjectiles: true,
        });
      }
      break;
    }
  }

  return {
    regions,
    obstacles,
    symmetry: n,
    // The match moves any spawn that lands in lava or a boulder to the nearest safe spot.
    spawns: {
      type: 'ring',
      center: CENTER,
      radius: ringInner > 0 ? (ringInner + R) / 2 : R * 0.72,
      groupSpacing: 70,
      angleOffset: (turn * 180) / Math.PI - 90,
    },
  };
}

/** A complete, validated map for a generated layout. */
export function generateLavaMap(
  seed: number,
  config: LavaArenaConfig = LAVA_ARENA_CONFIG,
): MapDefinition {
  const layout = generateLavaLayout(seed, config);
  return parseMap({
    formatVersion: 1,
    id: RANDOM_MAP_ID,
    name: 'Random Caldera',
    author: 'the map generator',
    description: 'A new symmetric layout every round.',
    modes: [LAVA_ARENA_MODE_ID],
    size: { width: SIZE, height: SIZE },
    terrain: {
      lava: {
        name: 'Lava',
        damagePerSecond: config.lava.damagePerSecond,
        color: '#c2410c',
        outline: '#f97316',
        emissive: true,
      },
      ground: { name: 'Basalt', color: '#3f3431', outline: '#ffb347' },
      bridge: { name: 'Bridge', color: '#4a3c36' },
    },
    background: 'lava',
    regions: layout.regions,
    obstacles: layout.obstacles,
    spawns: layout.spawns,
  });
}
