/**
 * Owner rule (DECISIONS.md, 2027-01-01): data received from Meta, TikTok or Google APIs is never sent to
 * OpenAI or any other AI model provider. Only the user's prompts and the files they upload (or Studio
 * generated for them) may be sent.
 *
 * Checked statically: find every module that calls an AI provider (the AI adapters in src/lib/providers/
 * and anything that imports them or the safety check), follow all their imports, and require that none of
 * those modules is a Meta, TikTok or Google module or reads the tables that hold platform data.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const SRC = join(ROOT, 'src');
const PROVIDERS = join(SRC, 'lib', 'providers');

/** Modules that talk to an ad platform: their API clients and the Studio code around them. */
const PLATFORM_MODULE = /(^|[-/])(meta|tiktok|google)[-.]|-ads(\.server)?\.js$|^ad-connection/;
/** Tables holding what the platforms sent: connection details, and what was published and its results. */
const PLATFORM_TABLES = /\b(AdAccountConnection|AdPublish)\b/;

const rel = (f: string) => relative(ROOT, f);
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(js|jsx)$/.test(name)) out.push(full);
  }
  return out;
}
function resolveImport(spec: string): string | null {
  if (!spec.startsWith('@/')) return null;
  const base = join(SRC, spec.slice(2).replace(/\?raw$/, ''));
  for (const c of [base, `${base}.js`, `${base}.jsx`, join(base, 'index.js')]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}
const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map((m) => resolveImport(m[1] ?? '')).filter((f): f is string => !!f);

// The AI adapters: every provider module that isn't an ad platform's.
const aiAdapters = readdirSync(PROVIDERS).filter((n) => !PLATFORM_MODULE.test(n)).map((n) => join(PROVIDERS, n));
const aiGateways = [...aiAdapters, join(SRC, 'lib', 'moderation.js'), join(SRC, 'lib', 'moderation.server.js'), join(SRC, 'lib', 'ai.server.js')];
// Everything that sends something to one of them.
const callers = walk(SRC).filter((f) => importsOf(f).some((i) => aiGateways.includes(i)));

function reachable(entries: string[]): Map<string, string> {
  const seen = new Map<string, string>();
  const stack: [string, string][] = entries.map((e) => [e, 'start']);
  while (stack.length) {
    const [file, from] = stack.pop()!;
    if (seen.has(file)) continue;
    seen.set(file, from);
    for (const i of importsOf(file)) stack.push([i, file]);
  }
  return seen;
}

describe('AI providers never receive platform data', () => {
  it('finds the AI adapters and the code that calls them', () => {
    const names = aiAdapters.map((f) => basename(f));
    for (const needed of ['base44-image.server.js', 'runway-video.server.js', 'elevenlabs-voice.server.js', 'openai-moderation.js']) expect(names).toContain(needed);
    expect(names.some((n) => PLATFORM_MODULE.test(n))).toBe(false);
    expect(callers.map(rel)).toEqual(expect.arrayContaining(['src/lib/job-fns.js', 'src/lib/uploads.server.js']));
  });

  it('no module on the AI side imports a Meta, TikTok or Google module, directly or through others', () => {
    const seen = reachable([...aiGateways.filter((f) => existsSync(f)), ...callers]);
    const bad = [...seen].filter(([f]) => PLATFORM_MODULE.test(basename(f))).map(([f, from]) => `${rel(f)} (imported by ${from === 'start' ? 'itself' : rel(from)})`);
    expect(bad).toEqual([]);
  });

  it('no module on the AI side reads the tables that hold platform data', () => {
    const seen = reachable([...aiGateways.filter((f) => existsSync(f)), ...callers]);
    const bad = [...seen.keys()].filter((f) => PLATFORM_TABLES.test(readFileSync(f, 'utf8'))).map(rel);
    expect(bad).toEqual([]);
  });

  it('recognises platform modules by name', () => {
    for (const n of ['meta-fns.js', 'tiktok-publishing.js', 'google-ads.server.js', 'meta-ads.js', 'ad-connection-auth.js', 'google-fns.js']) expect(PLATFORM_MODULE.test(n)).toBe(true);
    for (const n of ['job-fns.js', 'openai-moderation.js', 'runway-video.server.js', 'uploads.server.js', 'moderation.js']) expect(PLATFORM_MODULE.test(n)).toBe(false);
  });
});
