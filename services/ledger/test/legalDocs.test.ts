/** Legal review workflow (Phase 5): statuses, exact-version approval and publication control. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LEGAL_DOCUMENTS, LEGAL_STATUSES, ORIGIN_LABEL, STATUS_LABEL, approvalProblems, canMove, isEditable, normalizeBody, publishBlockers, sha256Text,
  // @ts-expect-error plain JavaScript module from the Base44 app
} from '../../../src/lib/legal-docs.js';

type V = { id: string; document_key: string; status: string; sha256: string; body: string };
const src = (p: string) => readFileSync(`../../${p}`, 'utf8');

describe('legal documents', () => {
  it('tracks all eleven documents, with the seven review statuses', () => {
    expect(LEGAL_DOCUMENTS.map((d: { key: string }) => d.key)).toEqual(['privacy', 'terms', 'cookies', 'refunds', 'tax', 'aup', 'saas_agreement', 'dev_agreement', 'msa', 'nda', 'dpa']);
    expect(LEGAL_STATUSES.map((s: string) => STATUS_LABEL[s])).toEqual(['Draft', 'Internal review', 'Awaiting lawyer review', 'Lawyer changes requested', 'Approved by counsel', 'Published', 'Superseded']);
    expect(ORIGIN_LABEL.ai_draft).toMatch(/AI-generated draft \(not legal advice\)/);
  });

  it('allows only draft, internal review and sending to counsel as direct moves; never approval or publication', () => {
    expect(canMove('draft', 'internal_review')).toBe(true);
    expect(canMove('internal_review', 'awaiting_counsel')).toBe(true);
    expect(canMove('awaiting_counsel', 'internal_review')).toBe(true);
    for (const to of ['approved', 'published', 'superseded', 'changes_requested']) for (const from of LEGAL_STATUSES) expect(canMove(from, to), `${from}→${to}`).toBe(false);
    expect(canMove('draft', 'awaiting_counsel')).toBe(false);
    expect(canMove('approved', 'draft')).toBe(false);
    expect(isEditable({ status: 'draft' })).toBe(true);
    for (const s of LEGAL_STATUSES.filter((x: string) => x !== 'draft')) expect(isEditable({ status: s })).toBe(false);
  });

  it('needs the reviewer, firm, jurisdictions, date and evidence before recording an approval', () => {
    expect(approvalProblems({ outcome: 'approved' })).toHaveLength(5);
    const ok = { outcome: 'approved', reviewer_name: 'A. Counsel', law_firm: 'Example LLP', jurisdictions: ['Delaware'], reviewed_at: '2027-01-05' };
    expect(approvalProblems(ok)).toEqual(["Attach counsel's written approval, or say where it's kept."]);
    expect(approvalProblems({ ...ok, evidence_file_uri: 'private://x' })).toEqual([]);
    expect(approvalProblems({ ...ok, evidence_note: 'Email of 5 Jan in the legal folder' })).toEqual([]);
    expect(approvalProblems({ ...ok, outcome: 'changes_requested' })).toEqual(['Enter the changes counsel asked for.']);
  });

  it('publishes only the exact text counsel approved', async () => {
    const body = normalizeBody('# Terms\r\n\r\nText  \n');
    expect(body).toBe('# Terms\n\nText\n');
    const sha = await sha256Text(body);
    const v: V = { id: 'v1', document_key: 'terms', status: 'approved', sha256: sha, body };
    const review = { version_id: 'v1', outcome: 'approved', approved_sha256: sha };
    expect(publishBlockers(v, review, sha)).toEqual([]);
    expect(publishBlockers({ ...v, status: 'awaiting_counsel' }, review, sha)[0]).toMatch(/Only a version approved by counsel/);
    expect(publishBlockers(v, null, sha)[0]).toMatch(/No approval by counsel/);
    expect(publishBlockers(v, { ...review, version_id: 'v2' }, sha)[0]).toMatch(/No approval by counsel/);
    const edited = await sha256Text(normalizeBody('# Terms\n\nText changed\n'));
    expect(publishBlockers(v, review, edited)[0]).toMatch(/isn't exactly the text counsel approved/);
  });

  it('keeps every write behind the administrator check, and reads published text without the service role', () => {
    const fns = src('src/lib/legal-fns.js');
    const blocks = fns.split(/^export const /m).slice(1);
    for (const b of blocks) {
      const name = b.split(' ')[0];
      if (name === 'getPublishedLegal' || name === 'listPublishedLegal') {
        expect(b, name).not.toMatch(/asServiceRole|requireStaff|\.create\(|\.update\(/);
        expect(b, name).toMatch(/context\.getBase44\(\)\.entities\.LegalPublication/);
      } else {
        expect(b, name).toMatch(/\.middleware\(\[requireUser\]\)/);
        expect(b, name).toMatch(/await requireStaff\(context, "admin\.only"\)/);
      }
    }
    // Publication is written in one place only, after publishBlockers.
    const writers = blocks.filter((b) => /LegalPublication\.(create|update)\(/.test(b)).map((b) => b.split(' ')[0]);
    expect(writers).toEqual(['publishLegalVersion']);
    expect(fns.indexOf('publishBlockers(v, review')).toBeLessThan(fns.indexOf('LegalPublication.update(previous.id'));
  });

  it('lets anyone read only LegalPublication, and keeps versions and reviews admin-only', () => {
    const rls = (n: string) => JSON.parse(src(`base44/entities/${n}.jsonc`).replace(/^\/\/.*$/gm, '')).rls;
    expect(rls('LegalPublication').read).toEqual({});
    for (const op of ['create', 'update', 'delete']) expect(rls('LegalPublication')[op]).toEqual({ user_condition: { role: 'admin' } });
    for (const n of ['LegalVersion', 'LegalReview']) for (const op of ['create', 'read', 'update', 'delete']) expect(rls(n)[op]).toEqual({ user_condition: { role: 'admin' } });
    expect(Object.keys(JSON.parse(src('base44/entities/LegalPublication.jsonc').replace(/^\/\/.*$/gm, '')).properties).join(' ')).not.toMatch(/email|user|by/);
  });

  it('gives every public document a page that shows only published text', () => {
    for (const d of LEGAL_DOCUMENTS.filter((x: { route: string | null }) => x.route && x.route !== '/privacy')) {
      const page = src(`src/routes${d.route}.jsx`);
      expect(page).toContain(`getPublishedLegal({ data: { key: "${d.key}" } })`);
    }
    expect(src('src/routes/privacy-policy.jsx')).toMatch(/redirect\(\{ to: "\/privacy"/);
  });
});

describe('starter drafts', () => {
  const dir = '../../src/content/legal/drafts';
  it('has a draft for every document except privacy, each marked as AI-generated and not legal advice', () => {
    for (const d of LEGAL_DOCUMENTS.filter((x: { key: string }) => x.key !== 'privacy')) {
      const raw = readFileSync(`${dir}/${d.key}.md`, 'utf8');
      expect(raw.split('\n')[0], d.key).toMatch(/^<!-- AI-generated .*Not (legal advice|a contract and not legal advice|tax or legal advice)/);
      expect(raw, d.key).not.toMatch(/origin:\s*internal/);
    }
  });
  it('keeps the brief\'s required commitments in the drafts', () => {
    const terms = readFileSync(`${dir}/terms.md`, 'utf8');
    const sections = [...terms.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
    expect(sections).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    expect(terms).toMatch(/don't promise that any Output is unique, accurate, free of errors, or free of third-party rights/);
    expect(terms).toMatch(/\*\*do not apply\*\* to: fraud/);
    expect(terms).toMatch(/not automatically subject to it/);
    expect(terms).toMatch(/Paying for development work does not by itself transfer any Advarix Technology/);
    const refunds = readFileSync(`${dir}/refunds.md`, 'utf8');
    expect(refunds).toMatch(/doesn't remove any cooling-off, cancellation or refund right/);
    expect(refunds).toMatch(/5–10 business days/);
    expect(refunds).toMatch(/completed\*\* only once the payment processor confirms it/);
    expect(refunds).not.toMatch(/deposits? (are|is) non-refundable/i);
    const tax = readFileSync(`${dir}/tax.md`, 'utf8');
    expect(tax).toMatch(/gross receipts tax on businesses: that is a tax on Advarix, \*\*not a sales tax charged to customers\*\*/);
    expect(tax).toMatch(/We don't charge a state or provincial tax just because you live there/);
  });
  it('renders every draft safely, with tables and linkable sections', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { renderLegalText } = await import('../../../src/lib/legal-pages.js');
    for (const d of LEGAL_DOCUMENTS.filter((x: { key: string }) => x.key !== 'privacy')) {
      const html = renderLegalText(readFileSync(`${dir}/${d.key}.md`, 'utf8'));
      expect(html, d.key).toMatch(/^<h1>/);
      expect(html, d.key).not.toMatch(/<!--|<script/);
    }
    const refunds = renderLegalText(readFileSync(`${dir}/refunds.md`, 'utf8'));
    expect(refunds).toContain('<div class="legal-table">');
    expect(refunds).toContain('<h2 id="request">How to request a refund</h2>');
  });
});
