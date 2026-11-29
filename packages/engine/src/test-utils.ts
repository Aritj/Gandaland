// Helpers for engine tests. Not exported from the package.
import { parseMap, type MapDefinition, type MapInput } from './map/map-schema.js';

/** 1000×1000 arena: lava background, ground circle r=300 at the center. */
export function testMap(overrides: Partial<MapInput> = {}): MapDefinition {
  return parseMap({
    formatVersion: 1,
    id: 'test',
    name: 'Test',
    author: 'tests',
    modes: ['test'],
    size: { width: 1000, height: 1000 },
    terrain: {
      lava: { damagePerSecond: 10, color: '#ff0000' },
      ground: { color: '#333333' },
      wall: { impassable: true, color: '#000000' },
    },
    background: 'lava',
    regions: [
      {
        id: 'platform',
        terrain: 'ground',
        shape: { type: 'circle', center: { x: 500, y: 500 }, radius: 300 },
      },
    ],
    spawns: { type: 'ring', center: { x: 500, y: 500 }, radius: 200 },
    ...overrides,
  });
}
