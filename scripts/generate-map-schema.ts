// Regenerates docs/map.schema.json from the engine's Zod map schema.
// Run with: pnpm maps:schema
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mapJsonSchema } from '../packages/engine/src/map/map-schema.js';

const out = fileURLToPath(new URL('../docs/map.schema.json', import.meta.url));
writeFileSync(out, JSON.stringify(mapJsonSchema(), null, 2) + '\n');
console.log(`Wrote ${out}`);
