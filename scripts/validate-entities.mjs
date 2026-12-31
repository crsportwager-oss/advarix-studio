// Checks every Base44 entity schema: valid JSON, a name matching the file, properties,
// required fields that exist, and tenant isolation on tenant-owned data (Section 45).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../base44/entities/', import.meta.url).pathname;
const GLOBAL = new Set(['Workspace', 'ProviderModel', 'Plan']); // platform-wide, not owned by one workspace
let failures = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const fail = (msg) => { failures++; console.error(`✗ ${file}: ${msg}`); };
  let schema;
  try { schema = JSON.parse(readFileSync(join(dir, file), 'utf8')); } catch (e) { fail(`invalid JSON (${e.message})`); continue; }
  if (schema.name !== file.replace(/\.json$/, '')) fail('name does not match file name');
  if (schema.type !== 'object' || typeof schema.properties !== 'object') fail('must be an object schema with properties');
  for (const r of schema.required ?? []) if (!(r in schema.properties)) fail(`required field "${r}" is not defined`);
  if (!GLOBAL.has(schema.name) && !(schema.required ?? []).includes('tenant_id')) fail('tenant-owned entity must require tenant_id');
  for (const [k, v] of Object.entries(schema.properties)) if (!v.description) fail(`field "${k}" has no description`);
}
if (failures) { console.error(`${failures} problem(s) found`); process.exit(1); }
console.log('All entity schemas are valid.');
