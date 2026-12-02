import { z } from 'zod';

/**
 * Maps are pure data (JSON). They never contain code, so they can be contributed via pull
 * request today and uploaded to a running server later. Both paths go through `parseMap`.
 *
 * The limits below exist so that a hostile or broken map can't hurt the server.
 */
export const MAP_FORMAT_VERSION = 1;

export const MAP_LIMITS = {
  maxWorldSize: 8000,
  maxRegions: 200,
  maxObstacles: 200,
  maxPolygonPoints: 64,
  maxTerrainTypes: 32,
  maxSpawnLayouts: 16,
  maxString: 200,
} as const;

const finite = z.number().finite();
const coord = finite.min(-MAP_LIMITS.maxWorldSize).max(MAP_LIMITS.maxWorldSize);
const positive = finite.positive().max(MAP_LIMITS.maxWorldSize);
const slug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and dashes');
const text = z.string().max(MAP_LIMITS.maxString);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'hex color like #ff8800');

export const vec2Schema = z.object({ x: coord, y: coord });

export const shapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('circle'), center: vec2Schema, radius: positive }),
  z.object({
    type: z.literal('rect'),
    center: vec2Schema,
    width: positive,
    height: positive,
  }),
  z.object({
    type: z.literal('polygon'),
    points: z.array(vec2Schema).min(3).max(MAP_LIMITS.maxPolygonPoints),
  }),
]);

export const terrainTypeSchema = z.object({
  name: text.optional(),
  /** Damage per second to units standing on it (lava, poison...). */
  damagePerSecond: finite.min(0).max(10000).default(0),
  /** Units cannot enter it (walls, rivers). */
  impassable: z.boolean().default(false),
  /** Projectiles are destroyed when entering it. */
  blocksProjectiles: z.boolean().default(false),
  /** Multiplies walking speed (mud < 1, ice > 1). */
  speedMultiplier: finite.min(0).max(10).default(1),
  /** Render hints. */
  color: color,
  outline: color.optional(),
  /** Glowing, animated look (lava, magic, water). */
  emissive: z.boolean().default(false),
  /** Tint of the animated shimmer on emissive terrain (default: lava orange). */
  shimmer: color.optional(),
});

export const regionSchema = z.object({
  /** Optional id so mode rules can find and change it (e.g. shrink "platform"). */
  id: slug.optional(),
  terrain: slug,
  shape: shapeSchema,
});

export const obstacleSchema = z.object({
  id: slug.optional(),
  center: vec2Schema,
  radius: positive,
  blocksUnits: z.boolean().default(true),
  blocksProjectiles: z.boolean().default(true),
  color: color.optional(),
  /** Breakable: hit points (spells wear it down; it shatters at 0). Omit for indestructible. */
  hp: positive.optional(),
});

export const spawnsSchema = z.discriminatedUnion('type', [
  /** Teams spread evenly around a circle, teammates grouped. Works for any team count. */
  z.object({
    type: z.literal('ring'),
    center: vec2Schema,
    radius: positive,
    /** Distance between teammates along the ring. */
    groupSpacing: positive.default(60),
    /** Rotation of the first team, in degrees. */
    angleOffset: finite.default(-90),
  }),
  /** Hand-placed points per team count: layouts[i].points[teamIndex][slotIndex]. */
  z.object({
    type: z.literal('fixed'),
    layouts: z
      .array(
        z.object({
          teams: z.number().int().min(1).max(16),
          points: z.array(z.array(vec2Schema).min(1).max(16)).min(1).max(16),
        }),
      )
      .min(1)
      .max(MAP_LIMITS.maxSpawnLayouts),
  }),
]);

export const mapSchema = z
  .object({
    /** Editor hint only; lets VS Code autocomplete map files. */
    $schema: z.string().optional(),
    formatVersion: z.literal(MAP_FORMAT_VERSION),
    id: slug,
    name: text.min(1),
    author: text.min(1),
    description: text.optional(),
    /** Mode ids this map is designed for, e.g. ["lava-arena"]. */
    modes: z.array(slug).min(1).max(16),
    /** The map: (0,0) to (width,height). Units stay inside unless the mode lets them past the edge (`outOfBounds`). */
    size: z.object({ width: positive, height: positive }),
    terrain: z
      .record(slug, terrainTypeSchema)
      .refine((t) => Object.keys(t).length <= MAP_LIMITS.maxTerrainTypes, 'too many terrain types'),
    /** Terrain everywhere no region covers. */
    background: slug,
    /** Painted in order; later regions win where they overlap. */
    regions: z.array(regionSchema).max(MAP_LIMITS.maxRegions).default([]),
    obstacles: z.array(obstacleSchema).max(MAP_LIMITS.maxObstacles).default([]),
    spawns: spawnsSchema,
  })
  .superRefine((map, ctx) => {
    const known = new Set(Object.keys(map.terrain));
    if (!known.has(map.background)) {
      ctx.addIssue({
        code: 'custom',
        path: ['background'],
        message: `unknown terrain "${map.background}"`,
      });
    }
    const regionIds = new Set<string>();
    map.regions.forEach((r, i) => {
      if (!known.has(r.terrain)) {
        ctx.addIssue({
          code: 'custom',
          path: ['regions', i, 'terrain'],
          message: `unknown terrain "${r.terrain}"`,
        });
      }
      if (r.id !== undefined) {
        if (regionIds.has(r.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['regions', i, 'id'],
            message: `duplicate region id "${r.id}"`,
          });
        }
        regionIds.add(r.id);
      }
    });
  });

/** A validated map, with defaults filled in. */
export type MapDefinition = z.output<typeof mapSchema>;
/** What a map author writes (defaults optional). */
export type MapInput = z.input<typeof mapSchema>;
export type Shape = z.output<typeof shapeSchema>;
export type TerrainType = z.output<typeof terrainTypeSchema>;
export type RegionDefinition = z.output<typeof regionSchema>;
export type ObstacleDefinition = z.output<typeof obstacleSchema>;
export type SpawnsDefinition = z.output<typeof spawnsSchema>;

export class MapValidationError extends Error {
  constructor(
    message: string,
    public readonly issues: readonly z.core.$ZodIssue[],
  ) {
    super(message);
    this.name = 'MapValidationError';
  }
}

/** Validate untrusted JSON into a map. Throws `MapValidationError` with readable details. */
export function parseMap(json: unknown): MapDefinition {
  const result = mapSchema.safeParse(json);
  if (!result.success) {
    throw new MapValidationError(
      `Invalid map:\n${z.prettifyError(result.error)}`,
      result.error.issues,
    );
  }
  return result.data;
}

/** JSON Schema for map files (used for editor autocompletion; see docs/adding-a-map.md). */
export function mapJsonSchema(): unknown {
  return z.toJSONSchema(mapSchema, { io: 'input', unrepresentable: 'any' });
}
