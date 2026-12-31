/** Consent and licence rules (src/lib/rights.js), Section 44 and the Section 24 acceptance test. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkCommercialUse, checkConsent, consentStatus, daysUntil, licenceStatus } from '../../../src/lib/rights.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { detectFileType } from '../../../src/lib/file-types.js';

const NOW = Date.parse('2027-01-15T12:00:00Z');
const DAY = 864e5;
const iso = (offsetDays: number) => new Date(NOW + offsetDays * DAY).toISOString();
const consent = (over: Record<string, unknown> = {}) => ({
  subject_name: 'Amara Obi', scope: 'likeness', permitted_uses: ['advertising', 'ai_likeness'],
  evidence_asset_id: 'ev1', granted_at: iso(-10), expires_at: iso(100), withdrawn_at: null, ...over,
});

describe('consentStatus', () => {
  it('works out the status from the dates', () => {
    expect(consentStatus(consent(), NOW)).toBe('active');
    expect(consentStatus(consent({ expires_at: iso(-1) }), NOW)).toBe('expired');
    expect(consentStatus(consent({ withdrawn_at: iso(-1) }), NOW)).toBe('withdrawn');
    expect(consentStatus(consent({ granted_at: iso(5) }), NOW)).toBe('not_started');
    expect(consentStatus(consent({ expires_at: null }), NOW)).toBe('active');
    expect(consentStatus(null, NOW)).toBe('missing');
  });
  it('treats withdrawal as final even before expiry', () => {
    expect(consentStatus(consent({ withdrawn_at: iso(-1), expires_at: iso(300) }), NOW)).toBe('withdrawn');
  });
});

describe('checkConsent (Section 24: no real-person likeness without consent)', () => {
  it('blocks generation when there is no consent record', () => {
    expect(checkConsent(null, { use: 'ai_likeness', kind: 'likeness' }, NOW)).toMatchObject({ ok: false, code: 'CONSENT_REQUIRED' });
  });
  it('allows a covered use', () => {
    expect(checkConsent(consent(), { use: 'ai_likeness', kind: 'likeness' }, NOW)).toEqual({ ok: true });
  });
  it('blocks uses the person did not agree to', () => {
    expect(checkConsent(consent(), { use: 'virtual_influencer', kind: 'likeness' }, NOW)).toMatchObject({ ok: false, code: 'CONSENT_REQUIRED' });
  });
  it('blocks voice cloning when only likeness was consented', () => {
    const r = checkConsent(consent({ permitted_uses: ['ai_voice'] }), { use: 'ai_voice', kind: 'voice' }, NOW);
    expect(r).toMatchObject({ ok: false });
    expect(r.reason).toMatch(/likeness only/);
  });
  it('allows both kinds when scope is both', () => {
    expect(checkConsent(consent({ scope: 'both', permitted_uses: ['ai_voice'] }), { use: 'ai_voice', kind: 'voice' }, NOW)).toEqual({ ok: true });
  });
  it('blocks withdrawn, expired and not-yet-started consent, and missing evidence', () => {
    for (const over of [{ withdrawn_at: iso(-1) }, { expires_at: iso(-1) }, { granted_at: iso(3) }, { evidence_asset_id: null }]) {
      expect(checkConsent(consent(over), { use: 'advertising' }, NOW).ok).toBe(false);
    }
  });
});

describe('licences', () => {
  const licence = (over: Record<string, unknown> = {}) => ({ id: 'L1', commercial_use: true, attribution_required: false, expires_at: null, ...over });
  it('reports status, warning 30 days before expiry', () => {
    expect(licenceStatus(licence(), NOW)).toBe('active');
    expect(licenceStatus(licence({ expires_at: iso(20) }), NOW)).toBe('expiring');
    expect(licenceStatus(licence({ expires_at: iso(45) }), NOW)).toBe('active');
    expect(licenceStatus(licence({ expires_at: iso(-1) }), NOW)).toBe('expired');
    expect(daysUntil(iso(20), NOW)).toBe(20);
  });
  it('requires a valid commercial licence before paid use (RIGHTS_UNVERIFIED)', () => {
    const asset = { licence_id: 'L1' };
    expect(checkCommercialUse({ licence_id: null }, null, NOW)).toMatchObject({ ok: false, code: 'RIGHTS_UNVERIFIED' });
    expect(checkCommercialUse(asset, licence({ commercial_use: false }), NOW)).toMatchObject({ ok: false });
    expect(checkCommercialUse(asset, licence({ expires_at: iso(-1) }), NOW)).toMatchObject({ ok: false });
    expect(checkCommercialUse(asset, licence({ id: 'other' }), NOW)).toMatchObject({ ok: false });
    expect(checkCommercialUse(asset, licence(), NOW)).toEqual({ ok: true, attribution: null });
    expect(checkCommercialUse(asset, licence({ attribution_required: true, attribution_text: 'Photo: Jane Doe' }), NOW)).toEqual({ ok: true, attribution: 'Photo: Jane Doe' });
  });
});

describe('consent documents', () => {
  const pdf = new Uint8Array([...'%PDF-1.7'].map((c) => c.charCodeAt(0)).concat(new Array(56).fill(0)));
  it('accepts PDFs only for consent documents, never in the asset library', () => {
    expect(detectFileType(pdf)).toBeNull();
    expect(detectFileType(pdf, { allowDocuments: true })?.mime).toBe('application/pdf');
  });
});
