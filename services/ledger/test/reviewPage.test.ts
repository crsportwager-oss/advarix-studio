/** The outside reviewer page (src/lib/review-page.server.js) with fake Base44 records. Section 39. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { hashPassword, hashToken, newToken } from '../../../src/lib/review-crypto.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { REVIEW } from '../../../src/lib/review-links.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { handleReview } from '../../../src/lib/review-page.server.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-03-01T12:00:00Z');

async function world(linkOver: Rec = {}, password: string | null = null) {
  const token = newToken();
  const tables: Record<string, Map<string, Rec>> = { ReviewLink: new Map(), ReviewComment: new Map(), Asset: new Map(), Workspace: new Map(), ActivityEvent: new Map(), Membership: new Map(), Project: new Map(), EmailNotification: new Map() };
  let n = 0;
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(NOW + n * 1000).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden <Touch>' });
  tables.Workspace!.set('ws2', { id: 'ws2', name: 'Other' });
  for (const a of [
    { id: 'a1', tenant_id: 'ws1', name: 'Hero <script>alert(1)</script>.png', type: 'image', status: 'ready', storage_key: 'k1' },
    { id: 'a2', tenant_id: 'ws1', name: 'Not shared.png', type: 'image', status: 'ready', storage_key: 'k2' },
    { id: 'a3', tenant_id: 'ws2', name: 'Other workspace.png', type: 'image', status: 'ready', storage_key: 'k3' },
    { id: 'a4', tenant_id: 'ws1', name: 'Consent form.pdf', type: 'other', status: 'ready', storage_key: 'k4', provenance: { source: 'consent_evidence' } },
  ]) tables.Asset!.set(a.id, a);
  const pw = password ? await hashPassword(password) : null;
  tables.ReviewLink!.set('l1', {
    id: 'l1', tenant_id: 'ws1', project_id: 'p1', title: 'Spring launch', message: 'Please look', asset_ids: ['a1', 'a3', 'a4'],
    token_hash: await hashToken(token), expires_at: '2027-03-08T12:00:00Z', allow_download: false,
    ...(pw ? { password_salt: pw.salt, password_hash: pw.hash } : {}), ...linkOver,
  });
  const sent: Rec[] = [];
  const deps: Rec = { entities, signedUrl: async (a: Rec) => `https://files.example/${a.storage_key}?sig=x` };
  const call = (o: Rec = {}) => handleReview({ method: o.method ?? 'GET', token: o.token ?? token, search: new URLSearchParams(o.query ?? ''), form: o.form ? new URLSearchParams(o.form) : null, cookieHeader: o.cookie ?? '', now: o.now ?? NOW, deps });
  return { token, tables, call, deps, sent, link: () => tables.ReviewLink!.get('l1')! };
}
const cookieFrom = (res: Rec) => String(res.headers['Set-Cookie']).split(';')[0];

describe('review page', () => {
  it('shares nothing and takes no comments once the workspace is closed, locked for deletion or erased', async () => {
    for (const status of ['deleting', 'closed', 'erased']) {
      const w = await world();
      w.tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden', status });
      const view = await w.call();
      expect(view.status).toBe(410);
      expect(view.body).not.toContain('files.example');
      expect(view.body).not.toContain('Hero');
      const post = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Kim', body: 'Looks good', decision: 'approved' } });
      expect(post.status).toBe(410);
      expect(w.tables.ReviewComment!.size).toBe(0);
    }
    const missing = await world();
    missing.tables.Workspace!.delete('ws1');
    expect((await missing.call()).status).toBe(410);
  });

  it('shows only the shared assets of this workspace, escaped, with no-referrer and no-store', async () => {
    const w = await world();
    const res = await w.call();
    expect(res.status).toBe(200);
    expect(res.body).toContain('Hero &lt;script&gt;alert(1)&lt;/script&gt;.png');
    expect(res.body).not.toContain('<script>');
    expect(res.body).toContain('Golden &lt;Touch&gt;');
    expect(res.body).not.toContain('Not shared');
    expect(res.body).not.toContain('Other workspace');
    expect(res.body).not.toContain('Consent form');
    expect(res.body).not.toContain('Download');
    expect(res.headers).toMatchObject({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    expect(res.headers['Content-Security-Policy']).toContain("default-src 'none'");
    expect(w.link().view_count).toBe(1);
  });

  it('an expired link fails, a revoked link fails, an unknown token fails', async () => {
    const w = await world();
    expect((await w.call({ now: Date.parse('2027-03-08T12:00:01Z') })).status).toBe(410);
    const r = await world({ revoked_at: '2027-03-01T00:00:00Z' });
    const res = await r.call();
    expect(res.status).toBe(410);
    expect(res.body).not.toContain('Hero');
    const u = await world();
    const bad = await u.call({ token: 'x'.repeat(43) });
    expect(bad.status).toBe(404);
    // Comments can't be posted to an expired link either.
    const post = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Ada', body: 'Hi', decision: 'comment' }, now: Date.parse('2027-04-01T00:00:00Z') });
    expect(post.status).toBe(410);
    expect(w.tables.ReviewComment!.size).toBe(0);
  });

  it('needs the password, locks after repeated wrong ones, and the session cookie opens it', async () => {
    const w = await world({}, 'correct horse');
    let res = await w.call();
    expect(res.body).toContain('needs a password');
    expect(res.body).not.toContain('Hero');
    for (let i = 0; i < REVIEW.MAX_FAILED - 1; i += 1) {
      res = await w.call({ method: 'POST', form: { action: 'password', password: 'nope' } });
      expect(res.headers.Location).toMatch(/e=password$/);
    }
    res = await w.call({ method: 'POST', form: { action: 'password', password: 'nope' } });
    expect(res.headers.Location).toMatch(/e=locked$/);
    // Even the right password is refused while locked.
    res = await w.call({ method: 'POST', form: { action: 'password', password: 'correct horse' } });
    expect(res.headers.Location).toMatch(/e=locked$/);
    const later = NOW + (REVIEW.LOCK_MINUTES + 1) * 60_000;
    res = await w.call({ method: 'POST', form: { action: 'password', password: 'correct horse' }, now: later });
    expect(res.status).toBe(303);
    const cookie = cookieFrom(res);
    expect(res.headers['Set-Cookie']).toContain('HttpOnly');
    expect(res.headers['Set-Cookie']).toContain(`Path=/api/public-routes/review/${w.token}`);
    res = await w.call({ cookie, now: later });
    expect(res.body).toContain('Hero');
    // Comments need the password too.
    const blocked = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Ada', body: 'Hi', decision: 'comment' }, now: later });
    expect(blocked.headers.Location).toBe(`/api/public-routes/review/${w.token}`);
    expect(w.tables.ReviewComment!.size).toBe(0);
    // Changing the password ends existing sessions.
    const pw = await hashPassword('another password');
    w.tables.ReviewLink!.set('l1', { ...w.link(), password_salt: pw.salt, password_hash: pw.hash });
    expect((await w.call({ cookie, now: later })).body).toContain('needs a password');
  });

  it('saves comments and decisions only on shared assets, and shows them as plain text', async () => {
    const w = await world();
    let res = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Ada', body: 'Make the <b>logo</b> bigger', decision: 'changes_requested' } });
    expect(res.headers.Location).toContain('ok=1');
    expect([...w.tables.ReviewComment!.values()][0]).toMatchObject({ tenant_id: 'ws1', review_link_id: 'l1', project_id: 'p1', asset_id: 'a1', author_type: 'reviewer', decision: 'changes_requested' });
    expect([...w.tables.ActivityEvent!.values()]).toEqual([expect.objectContaining({ tenant_id: 'ws1', actor_type: 'reviewer', actor_name: 'Ada', action: 'review.changes', target_name: 'Spring launch' })]);
    for (const asset_id of ['a2', 'a3', 'a4']) {
      res = await w.call({ method: 'POST', form: { action: 'comment', asset_id, name: 'Ada', body: 'x', decision: 'comment' } });
      expect(res.headers.Location).toContain('e=asset');
    }
    res = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: '', body: 'x', decision: 'comment' } });
    expect(res.headers.Location).toContain('e=comment');
    res = await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Ada', body: 'x', decision: 'delete_everything' } });
    expect(res.headers.Location).toContain('e=comment');
    expect(w.tables.ReviewComment!.size).toBe(1);
    const page = await w.call({ cookie: 'rv_name=Ada' });
    expect(page.body).toContain('Make the &lt;b&gt;logo&lt;/b&gt; bigger');
    expect(page.body).toContain('Changes requested');
    expect(page.body).toContain('value="Ada"');
  });

  it('offers downloads only when the link allows them', async () => {
    const w = await world({ allow_download: true });
    expect((await w.call()).body).toContain('Download');
  });

  it('emails the member who made the link when a reviewer leaves feedback', async () => {
    const w = await world({ created_by_email: 'amara@example.com' });
    w.tables.Membership!.set('m1', { id: 'm1', tenant_id: 'ws1', user_email: 'amara@example.com', status: 'active', role: 'editor' });
    w.tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring glow' });
    w.deps.sendEmail = async (m: Rec) => { w.sent.push(m); };
    w.deps.appUrl = 'https://studio.example.com';
    await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Maya <i>', body: 'Approved!', decision: 'approved' } });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ to: 'amara@example.com', subject: 'Maya <i> approved an asset on "Spring launch"' });
    expect(w.sent[0]!.html).toContain('Maya &lt;i&gt;');
    expect(w.sent[0]!.html).toContain('https://studio.example.com/w/ws1/projects/p1?tab=review');
    // A second comment soon after doesn't send another email.
    await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Maya', body: 'One more thing', decision: 'comment' } });
    expect(w.sent).toHaveLength(1);
  });

  it("sends feedback to the owners and admins once the link's creator has left", async () => {
    const w = await world({ created_by_email: 'amara@example.com' });
    for (const m of [
      { id: 'm1', user_email: 'amara@example.com', status: 'revoked', role: 'editor' },
      { id: 'm2', user_email: 'owner@example.com', status: 'active', role: 'owner' },
      { id: 'm3', user_email: 'admin@example.com', status: 'active', role: 'admin' },
      { id: 'm4', user_email: 'viewer@example.com', status: 'active', role: 'viewer' },
    ]) w.tables.Membership!.set(m.id, { tenant_id: 'ws1', ...m });
    w.deps.sendEmail = async (m: Rec) => { w.sent.push(m); };
    await w.call({ method: 'POST', form: { action: 'comment', asset_id: 'a1', name: 'Maya', body: 'Change the colour', decision: 'changes_requested' } });
    expect(w.sent.map((m) => m.to).sort()).toEqual(['admin@example.com', 'owner@example.com']);
  });
});

describe('feedbackRecipients', () => {
  it('prefers the active creator, falls back to owners and admins, never to former members', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { feedbackRecipients } = await import('../../../src/lib/review-links.js');
    const members = [
      { user_email: 'Amara@Example.com', status: 'active', role: 'editor' },
      { user_email: 'owner@example.com', status: 'active', role: 'owner' },
      { user_email: 'gone@example.com', status: 'revoked', role: 'admin' },
    ];
    expect(feedbackRecipients(members, 'amara@example.com')).toEqual(['amara@example.com']);
    expect(feedbackRecipients(members, 'left@example.com')).toEqual(['owner@example.com']);
    expect(feedbackRecipients(members, null)).toEqual(['owner@example.com']);
    expect(feedbackRecipients([], 'x@example.com')).toEqual([]);
  });
});

