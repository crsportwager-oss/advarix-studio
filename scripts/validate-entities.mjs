// Checks every Base44 entity schema in base44/entities/*.jsonc:
// valid JSONC, a name matching the file, properties, required fields that exist,
// tenant isolation on workspace-owned data (Section 45), and access rules (rls)
// for all four operations that never leave workspace data open to everyone.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../base44/entities/', import.meta.url).pathname;
// Published content anyone may read, with no personal data; writes stay admin-only.
const PUBLIC_READ = new Set(['LegalPublication']);
const GLOBAL = new Set(['Workspace', 'ProviderModel', 'Plan', 'CreditPack', 'AccountDeletion', 'SupportRequest', 'TickRun', 'PlatformSetting', 'PromoGrant', 'PlatformStaff', 'AdminAudit', 'Competitor', 'DataDeletionRequest', 'LegalVersion', 'LegalReview', 'LegalPublication', 'TaxRegistration', 'AgreementAcceptance']); // platform-wide, not owned by one workspace
const OPS = ['create', 'read', 'update', 'delete'];

/** Remove // and /* *\/ comments outside strings, so JSONC parses as JSON. */
function stripComments(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === '"') inString = false;
    } else if (c === '"') { inString = true; out += c; }
    else if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; }
    else if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; }
    else out += c;
  }
  return out;
}

let failures = 0;
const files = readdirSync(dir);
for (const file of files) {
  const fail = (msg) => { failures++; console.error(`✗ ${file}: ${msg}`); };
  if (!file.endsWith('.jsonc')) { fail('entity files must use the .jsonc extension (Base44 layout)'); continue; }
  let schema;
  try { schema = JSON.parse(stripComments(readFileSync(join(dir, file), 'utf8'))); } catch (e) { fail(`invalid JSONC (${e.message})`); continue; }
  if (schema.name !== file.replace(/\.jsonc$/, '')) fail('name does not match file name');
  if (schema.type !== 'object' || typeof schema.properties !== 'object') fail('must be an object schema with properties');
  if (!schema.description) fail('entity needs a description');
  for (const r of schema.required ?? []) if (!(r in schema.properties)) fail(`required field "${r}" is not defined`);
  if (!GLOBAL.has(schema.name) && !(schema.required ?? []).includes('tenant_id')) fail('workspace-owned entity must require tenant_id');
  for (const [k, v] of Object.entries(schema.properties)) if (!v.description) fail(`field "${k}" has no description`);
  if (!schema.rls || typeof schema.rls !== 'object') fail('missing rls access rules');
  else {
    for (const op of OPS) {
      const rule = schema.rls[op];
      if (rule === undefined) fail(`rls.${op} is missing`);
      // An empty rule ({}) lets anyone do this. Never allowed for workspace data or platform config.
      else if (rule && typeof rule === 'object' && Object.keys(rule).length === 0 && !(op === 'read' && PUBLIC_READ.has(schema.name))) fail(`rls.${op} is open to everyone`);
    }
  }
}
if (failures) { console.error(`${failures} problem(s) found`); process.exit(1); }
console.log(`All ${files.length} entity schemas are valid.`);
