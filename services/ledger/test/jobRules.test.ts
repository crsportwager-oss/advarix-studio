/** Pre-charge checks for generation requests (src/lib/job-rules.js): Sections 16, 24, 44. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkGenerationRequest } from '../../../src/lib/job-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { FINAL_STATES, JOB_STATES, getModel } from '../../../src/lib/models.js';

const NOW = Date.parse('2027-01-15T12:00:00Z');
const model = getModel('base44.generate-image');
const iso = (days: number) => new Date(NOW + days * 864e5).toISOString();
const licence = { id: 'L1', commercial_use: true, attribution_required: false, expires_at: null };
const ref = (over: Record<string, unknown> = {}) => ({ asset: { id: 'a1', name: 'serum.jpg', type: 'image', status: 'ready', licence_id: 'L1', ...over }, licence });
const consent = { scope: 'likeness', permitted_uses: ['ai_likeness'], evidence_asset_id: 'ev', granted_at: iso(-5), expires_at: null, withdrawn_at: null };
const ok = { model, prompt: 'A gold serum bottle on marble', count: 2 };
const codes = (input: Record<string, unknown>) => checkGenerationRequest(input, NOW).map((p: { code: string }) => p.code);

describe('checkGenerationRequest', () => {
  it('accepts a plain request', () => {
    expect(checkGenerationRequest(ok, NOW)).toEqual([]);
  });
  it('checks the description, count and number of references', () => {
    expect(codes({ ...ok, prompt: ' a ' })).toEqual(['VALIDATION_FAILED']);
    expect(codes({ ...ok, count: 0 })).toEqual(['VALIDATION_FAILED']);
    expect(codes({ ...ok, count: model.maxCount + 1 })).toEqual(['VALIDATION_FAILED']);
    expect(codes({ ...ok, count: 1.5 })).toEqual(['VALIDATION_FAILED']);
    expect(codes({ ...ok, references: Array.from({ length: 5 }, () => ref()) })).toEqual(['VALIDATION_FAILED']);
    expect(codes({ ...ok, model: null })).toEqual(['VALIDATION_FAILED']);
  });
  it("blocks words the brand kit doesn't allow", () => {
    const brand = { name: 'Golden Touch', banned_terms: ['miracle', 'cures'] };
    const [p] = checkGenerationRequest({ ...ok, prompt: 'Miracle serum that cures wrinkles', brand }, NOW);
    expect(p).toMatchObject({ code: 'POLICY_BLOCKED' });
    expect(p.message).toContain('miracle, cures');
    expect(checkGenerationRequest({ ...ok, prompt: 'A miraculous glow', brand }, NOW)).toEqual([]);
  });
  it('requires a commercial licence for every reference (RIGHTS_UNVERIFIED)', () => {
    expect(checkGenerationRequest({ ...ok, references: [ref()] }, NOW)).toEqual([]);
    expect(codes({ ...ok, references: [{ asset: ref().asset, licence: null }] })).toEqual(['RIGHTS_UNVERIFIED']);
    expect(codes({ ...ok, references: [{ asset: ref().asset, licence: { ...licence, expires_at: iso(-1) } }] })).toEqual(['RIGHTS_UNVERIFIED']);
    expect(codes({ ...ok, references: [ref({ type: 'video' })] })).toEqual(['VALIDATION_FAILED']);
  });
  it('requires active consent covering AI likeness when a real person is shown (Section 24)', () => {
    expect(codes({ ...ok, person: { consent: null } })).toEqual(['CONSENT_REQUIRED']);
    expect(checkGenerationRequest({ ...ok, person: { consent } }, NOW)).toEqual([]);
    expect(codes({ ...ok, person: { consent: { ...consent, withdrawn_at: iso(-1) } } })).toEqual(['CONSENT_REQUIRED']);
    expect(codes({ ...ok, person: { consent: { ...consent, permitted_uses: ['advertising'] } } })).toEqual(['CONSENT_REQUIRED']);
    expect(codes({ ...ok, person: { consent: { ...consent, scope: 'voice' } } })).toEqual(['CONSENT_REQUIRED']);
  });
  it('reports every problem at once', () => {
    expect(codes({ ...ok, count: 9, person: { consent: null }, references: [{ asset: ref().asset, licence: null }] }))
      .toEqual(['VALIDATION_FAILED', 'RIGHTS_UNVERIFIED', 'CONSENT_REQUIRED']);
  });
});

describe('job states', () => {
  it('has a plain-language label for every Appendix B state', () => {
    expect(Object.keys(JOB_STATES).sort()).toEqual(['cancelled', 'estimated', 'failed_policy', 'failed_technical', 'partially_succeeded', 'queued', 'reconciled', 'reserved', 'running', 'succeeded']);
    expect([...FINAL_STATES].every((s) => s in JOB_STATES)).toBe(true);
  });
});
