/**
 * C14 — no AI provider SDK, API host or Base44 generation call may be used outside a providers folder
 * (services/ledger/src/providers/ or src/lib/providers/). Adapters there run only for a reserved job,
 * which keeps every billable call behind the cost gateway (Section 11).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const ALLOWED_DIRS = [['services', 'ledger', 'src', 'providers'], ['src', 'lib', 'providers']].map((d) => d.join(sep) + sep);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'docs']);
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/;

const FORBIDDEN = [
  /from ['"](openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|replicate|@runwayml\/sdk|lumaai|@fal-ai\/client|elevenlabs|stability-ai)['"]/,
  /require\(['"](openai|@anthropic-ai\/sdk|replicate|elevenlabs)['"]\)/,
  // Base44's built-in AI calls are billable too.
  /\b(GenerateImage|GenerateVideo|GenerateSpeech|InvokeLLM|ExtractDataFromUploadedFile)\s*\(/,
  /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.replicate\.com|api\.runwayml\.com|api\.lumalabs\.ai|api\.elevenlabs\.io|api\.stability\.ai|api\.bfl\.ml|api\.klingai\.com|dashscope\.aliyuncs\.com/,
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (CODE_EXT.test(name)) out.push(full);
  }
  return out;
}

describe('C14 — provider isolation', () => {
  it('finds no provider SDK imports or API hosts outside the providers folder', () => {
    const offenders: string[] = [];
    for (const file of walk(REPO_ROOT)) {
      const rel = relative(REPO_ROOT, file);
      if (ALLOWED_DIRS.some((d) => rel.startsWith(d)) || rel.endsWith('providerIsolation.test.ts') || rel.endsWith('package-lock.json')) continue;
      const text = readFileSync(file, 'utf8');
      if (FORBIDDEN.some((re) => re.test(text))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
