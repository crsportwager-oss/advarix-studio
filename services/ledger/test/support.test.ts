/** Customer support (Section 43): limits, conversation state, emails, and erasure with the account. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { SUPPORT_LIMITS, canAddMessage, customerEmail, staffEmail, submitBlocker, withMessage } from '../../../src/lib/support.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { eraseAccount } from '../../../src/lib/account-deletion.server.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-01-10T12:00:00Z');
const req = (over: Rec = {}) => ({ id: 'r', status: 'open', created_date: '2027-01-01T00:00:00Z', ...over });

describe('limits', () => {
  it('allows up to five open requests and ten new ones a day', () => {
    expect(submitBlocker([], NOW)).toBeNull();
    expect(submitBlocker(Array.from({ length: 5 }, () => req()), NOW)).toMatch(/5 requests open/);
    expect(submitBlocker([...Array.from({ length: 4 }, () => req()), ...Array.from({ length: 20 }, () => req({ status: 'closed' }))], NOW)).toBeNull();
    const today = Array.from({ length: 10 }, () => req({ status: 'closed', created_date: '2027-01-10T08:00:00Z' }));
    expect(submitBlocker(today, NOW)).toMatch(/a lot of requests today/);
  });
  it('caps the conversation length', () => {
    expect(canAddMessage({ messages: Array.from({ length: SUPPORT_LIMITS.messages - 1 }) })).toBe(true);
    expect(canAddMessage({ messages: Array.from({ length: SUPPORT_LIMITS.messages }) })).toBe(false);
  });
});

describe('conversation state', () => {
  const at = new Date('2027-01-10T12:00:00Z');
  it('waits for support after the customer writes, and for the customer after support answers', () => {
    const a = withMessage({}, { from: 'customer', body: '  Credits missing  ' }, at);
    expect(a).toMatchObject({ status: 'open', closed_at: null, messages: [{ from: 'customer', body: 'Credits missing', at: at.toISOString() }] });
    const b = withMessage(a, { from: 'support', body: 'Added them.' }, at);
    expect(b.status).toBe('answered');
    expect(b.messages).toHaveLength(2);
    expect(withMessage(b, { from: 'support', body: 'Closing.', close: true }, at)).toMatchObject({ status: 'closed', closed_at: at.toISOString() });
    // A customer message reopens a closed request.
    expect(withMessage({ status: 'closed', messages: [] }, { from: 'customer', body: 'Still broken' }, at).status).toBe('open');
  });
});

describe('emails', () => {
  const r = { subject: 'Pack <b>missing</b>', requester_email: 'ann@golden.example', requester_name: 'Ann', category: 'billing', workspace_name: 'Golden & Co' };
  it('tells staff who asked and escapes everything in HTML', () => {
    const e = staffEmail(r, { body: 'Bought <script>x</script>\nyesterday', appUrl: 'https://studio.example' });
    expect(e.subject).toBe('New support request: Pack <b>missing</b>');
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;script&gt;');
    expect(e.html).toContain('Golden &amp; Co');
    expect(e.html).toContain('<br>');
    expect(e.text).toContain('https://studio.example/admin/support');
    expect(staffEmail(r, { body: 'more', followUp: true }).subject).toMatch(/^Follow-up:/);
  });
  it("sends the customer support's reply without anyone's address", () => {
    const e = customerEmail(r, { body: 'Added 500 credits.', closed: true, appUrl: 'https://studio.example' });
    expect(e.subject).toBe('Re: Pack <b>missing</b>');
    expect(e.text).toContain("We've closed this request");
    expect(e.text).not.toContain('ann@golden.example');
    expect(e.html).toContain('https://studio.example/help');
  });
});

describe('erasure', () => {
  it("deletes a deleted account's support requests and nobody else's", async () => {
    const store: Record<string, Rec[]> = {
      SupportRequest: [{ id: 's1', requester_email: 'leaver@golden.example' }, { id: 's2', requester_email: 'stays@golden.example' }],
    };
    const handler = (name: string) => ({
      filter: async (q: Rec) => (store[name] ?? []).filter((x) => Object.entries(q).every(([k, v]) => x[k] === v)),
      deleteMany: async (q: Rec) => { const n = (store[name] ?? []).length; store[name] = (store[name] ?? []).filter((x) => !Object.entries(q).every(([k, v]) => x[k] === v)); return { deleted: n - store[name]!.length }; },
    });
    const entities = new Proxy({}, { get: (_t, name: string) => handler(name) });
    await eraseAccount({ entities, marker: { user_email: 'leaver@golden.example', tenant_ids: [] }, ledgerOn: false });
    expect(store.SupportRequest!.map((x) => x.id)).toEqual(['s2']);
  });
  it('removes the workspace name from support requests when a workspace is erased', () => {
    expect(readFileSync('../../src/lib/workspace-deletion.server.js', 'utf8')).toMatch(/SupportRequest\.update\(r\.id, \{ workspace_name: null \}\)/);
  });
});

describe('email subjects stay on one line', () => {
  it('turns line breaks in names and summaries into spaces', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const support = await import('../../../src/lib/support.js');
    // @ts-expect-error plain JavaScript module from the Base44 app
    const deletion = await import('../../../src/lib/workspace-deletion.js');
    // @ts-expect-error plain JavaScript module from the Base44 app
    const breakers = await import('../../../src/lib/breakers.js');
    const evil = 'Hi\r\nBcc: x@evil.example\u2028next';
    const req = { subject: evil, category: 'other', requester_name: 'Lee', messages: [{ from: 'customer', body: 'b', at: '2027-01-01T00:00:00Z' }] };
    const subjects = [
      support.staffEmail(req, { body: 'b' }).subject,
      support.customerEmail(req, { body: 'b' }).subject,
      deletion.deletionRequestedEmail({ workspaceName: evil, dueAt: '2027-01-08T00:00:00Z' }).subject,
      breakers.breakerAlertEmail([{ scope: 'workspace', scopeId: 'w1' }], { names: { w1: evil } }).subject,
    ].filter(Boolean);
    expect(subjects).toHaveLength(4);
    for (const s of subjects) expect(s).not.toMatch(/[\r\n\u2028]/);
  });
});
