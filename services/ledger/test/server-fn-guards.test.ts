/**
 * Every Base44 server function signs the caller in and checks what they may do (AGENTS.md rules).
 * Static: reads the app's source, so a new server function without these fails CI.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = '../../src';
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(js|jsx)$/.test(f) ? [p] : []; });

// Server functions that act only on the caller's own records, so no workspace or admin role applies.
// Each is scoped by the signed-in user's email; adding one here needs the same care.
const SELF_SCOPED: Record<string, string> = {
  'server-fns.js:getMyWorkspaces': 'lists the memberships of the signed-in email',
  'server-fns.js:createWorkspace': 'makes the caller owner of a new workspace; capped at 20',
  'server-fns.js:answerInvitation': 'only an invitation addressed to the signed-in email',
  'account-deletion-fns.js:getAccountDeletion': 'reads the signed-in email\'s own memberships',
  'support-fns.js:getMySupport': 'lists requests and memberships of the signed-in email only',
  'support-fns.js:submitSupportRequest': 'creates a request for the signed-in email; a named workspace must be one of their active memberships',
  'support-fns.js:replyToMySupport': 'only a request whose requester is the signed-in email',
  'support-fns.js:closeMySupport': 'only a request whose requester is the signed-in email',
  'account-deletion-fns.js:deleteMyAccount': 'deletes the signed-in account and erases records found by its own email',
  'staff-fns.js:getMyStaffRole': "returns only the signed-in person's own staff role",
  'acceptance-fns.js:getMyAgreements': "reads only the signed-in email's own acceptance records, and what's published",
  'acceptance-fns.js:acceptAgreements': 'records acceptance for the signed-in email only, of the versions published now',
};
// Deliberately public: they read only published legal text (LegalPublication, readable by anyone) with the
// visitor's own client, never the service role. Checked below.
const PUBLIC_READ: Record<string, string> = {
  'legal-fns.js:getPublishedLegal': 'the published text of one public legal page',
  'legal-fns.js:listPublishedLegal': 'which public legal pages are live, for footers',
};
const ROLE_CHECK = /requireWorkspaceRole\(|requirePlatformAdmin\(|requireStaff\(/;

const fns = walk(SRC).flatMap((file) => {
  const s = readFileSync(file, 'utf8');
  return s.split(/(?=export const \w+ = createServerFn)/).slice(1).map((body) => ({
    key: `${file.split('/').pop()}:${body.match(/export const (\w+)/)![1]}`,
    file,
    body: body.split(/\nexport /)[0]!,
  }));
});

describe('server function guards', () => {
  it('finds the server functions', () => {
    expect(fns.length).toBeGreaterThan(100);
    // Every createServerFn is an exported const we can see (no anonymous or re-wrapped ones slipping past).
    const code = (f: string) => readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const total = walk(SRC).reduce((n, f) => n + (code(f).match(/createServerFn\(/g)?.length ?? 0), 0);
    expect(fns.length).toBe(total);
  });

  it('every one requires a signed-in user', () => {
    const missing = fns.filter((f) => !PUBLIC_READ[f.key] && !/\.middleware\(\[requireUser\]\)/.test(f.body)).map((f) => f.key);
    expect(missing).toEqual([]);
    for (const key of Object.keys(PUBLIC_READ)) {
      const f = fns.find((x) => x.key === key);
      expect(f, key).toBeDefined();
      expect(f!.body, key).not.toMatch(/asServiceRole|serviceEntities|\.create\(|\.update\(|\.delete\(/);
      expect(f!.body, key).toMatch(/context\.getBase44\(\)\.entities\.LegalPublication\./);
    }
  });

  it('every one checks a workspace role or platform admin, unless it only touches the caller\'s own records', () => {
    const missing = fns.filter((f) => !ROLE_CHECK.test(f.body) && !SELF_SCOPED[f.key] && !PUBLIC_READ[f.key]).map((f) => f.key);
    expect(missing).toEqual([]);
    // The exceptions list stays honest: each still exists and still has no role check.
    for (const key of Object.keys(SELF_SCOPED)) {
      const f = fns.find((x) => x.key === key);
      expect(f, key).toBeDefined();
      expect(ROLE_CHECK.test(f!.body), `${key} now has a role check; remove it from SELF_SCOPED`).toBe(false);
    }
  });

  it('every one that reads input validates it first', () => {
    const missing = fns.filter((f) => /handler\(async \(\{[^}]*\bdata\b/.test(f.body) && !/\.validator\(/.test(f.body)).map((f) => f.key);
    expect(missing).toEqual([]);
  });

  it('checks access before using service-role data', () => {
    // In each handler, the role check comes before the first service-role read or write.
    const late = fns.filter((f) => !SELF_SCOPED[f.key] && !PUBLIC_READ[f.key]).filter((f) => {
      const h = f.body.slice(f.body.indexOf('.handler('));
      const check = h.search(ROLE_CHECK);
      const use = h.search(/asServiceRole|serviceEntities\(/);
      return check === -1 || (use !== -1 && use < check);
    }).map((f) => f.key);
    expect(late).toEqual([]);
  });

  it('never forwards, logs or returns request headers: only reads named ones', () => {
    // Allowed reads: a size limit, the review page's own cookie, and the ledger tick's and Stripe's signatures. Anything else (the whole headers
    // object, another header) needs a review against the AGENTS.md rule first.
    const ALLOWED = /^request\.headers\.get\("(content-length|cookie|x-advarix-timestamp|x-advarix-signature|stripe-signature)"\)/;
    const offenders = walk(SRC).filter((f) => !f.includes('error-capture') && !f.endsWith('src/server.js')).flatMap((f) => {
      const s = readFileSync(f, 'utf8');
      const uses = [...s.matchAll(/request\.headers\b[^;\n]*/g)].map((m) => m[0]);
      const bad = uses.filter((u) => !ALLOWED.test(u));
      if (/getRequestHeaders?\(/.test(s)) bad.push('getRequestHeader(s)');
      return bad.map((u) => `${f}: ${u.slice(0, 60)}`);
    });
    expect(offenders).toEqual([]);
  });
});
