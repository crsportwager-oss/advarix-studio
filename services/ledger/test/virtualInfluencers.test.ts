/** Virtual influencers (Section 24): consent for real-person likeness, disclosure, authorized products, claims, calendar. */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as R from '../../../src/lib/influencer-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as X from '../../../src/lib/disclosure-metadata.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { characterProblems } from '../../../src/lib/identity-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { loadCharacter } from '../../../src/lib/character.server.js';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const W = { id: 'w1' };
type Rec = Record<string, unknown> & { id: string };
/** A stand-in for Base44 entities: records by entity name. */
function fakeEntities(records: Record<string, Rec[]>) {
  const api: Record<string, { get: (id: string) => Promise<Rec> }> = {};
  for (const [name, list] of Object.entries(records)) {
    api[name] = { get: async (id: string) => { const r = list.find((x) => x.id === id); if (!r) throw new Error('not found'); return r; } };
  }
  return api;
}
const refImage = { id: 'a1', tenant_id: 'w1', name: 'nia.jpg', type: 'image', status: 'ready', licence_id: 'l1' };
const licence = { id: 'l1', tenant_id: 'w1', commercial_use: true, expires_at: null };
const niaChar = { id: 'c1', tenant_id: 'w1', name: 'Nia', status: 'active', real_person: true, consent_record_id: null, references: [{ asset_id: 'a1', confirmed_by: 'm1', confirmed_at: '2027-01-01T00:00:00Z' }] };
const consent = { id: 'cr1', tenant_id: 'w1', subject_name: 'Nia Campbell', scope: 'likeness', permitted_uses: ['ai_likeness', 'advertising'], evidence_asset_id: 'ev1', granted_at: '2026-06-01T00:00:00Z', withdrawn_at: null, expires_at: null };

const influencer = { id: 'i1', name: 'Nia Nova', character_id: 'c1', status: 'active', disclosure_label: R.defaultLabel('Nia Nova'), products: [] as Rec[] };
const image = { id: 'g1', tenant_id: 'w1', name: 'market.png', type: 'image', status: 'ready', provenance: { character_id: 'c1' } };
const passed = { state: 'passed', drift: 14 };
const lifestyle = { id: 'p1', date: '2027-01-09', platform: 'instagram', kind: 'lifestyle', caption: 'Saturday at Kensington Market.', asset_ids: ['g1'] };

describe('(acceptance) a real person\'s likeness without consent blocks generation and approval', () => {
  it('an influencer whose character is based on a real person, with no consent on record, is blocked', async () => {
    const who = await loadCharacter(fakeEntities({ Character: [niaChar], Asset: [refImage], Licence: [licence], ConsentRecord: [] }), W, 'c1');
    const problems = characterProblems(who, NOW);
    expect(problems).toEqual([{ code: 'CONSENT_REQUIRED', message: 'No consent is recorded for this person.' }]);
    // The same check stops a post being approved or exported...
    const post = R.postProblems({ influencer, post: lifestyle, characterProblems: problems, images: [{ asset: image, check: passed }] }, NOW);
    expect(post.map((p: { code: string }) => p.code)).toEqual(['CONSENT_REQUIRED']);
    // ...and images being made: the Create tab's estimate and approval both run characterProblems on the character.
    const jobs = readFileSync(new URL('../../../src/lib/job-fns.js', import.meta.url), 'utf8');
    const est = jobs.slice(jobs.indexOf('export const estimateGeneration'), jobs.indexOf('export const approveGeneration'));
    expect(est).toMatch(/characterProblems\(who\)/);
    expect(jobs.slice(jobs.indexOf('export const approveGeneration'))).toMatch(/characterProblems\(who\)/);
  });
  it('consent that was withdrawn, or doesn\'t cover AI likeness, blocks it too; active consent lets it through', async () => {
    const withConsent = (c: Rec) => loadCharacter(fakeEntities({ Character: [{ ...niaChar, consent_record_id: 'cr1' }], Asset: [refImage], Licence: [licence], ConsentRecord: [c] }), W, 'c1');
    expect(characterProblems(await withConsent({ ...consent, withdrawn_at: '2026-12-20T00:00:00Z' }), NOW)[0].message).toBe('Nia Campbell has withdrawn consent.');
    expect(characterProblems(await withConsent({ ...consent, permitted_uses: ['advertising'] }), NOW)[0].message).toMatch(/didn't consent to: AI-generated images/);
    // A consent record from another workspace doesn't count.
    expect(characterProblems(await withConsent({ ...consent, tenant_id: 'other' }), NOW)[0].code).toBe('CONSENT_REQUIRED');
    expect(characterProblems(await withConsent(consent), NOW)).toEqual([]);
  });
  it('the server re-checks the character on approval and on export', () => {
    const src = readFileSync(new URL('../../../src/lib/influencer-fns.js', import.meta.url), 'utf8');
    expect(src).toMatch(/characterProblems: who \? characterProblems\(who\) : \[\]/);
    const review = src.slice(src.indexOf('export const reviewPost'), src.indexOf('export const exportInfluencerPost'));
    expect(review).toMatch(/const \{ problems \} = await postContext\([^)]*\);\s*if \(problems\.length\) throw blocked\(problems\);/);
    const exp = src.slice(src.indexOf('export const exportInfluencerPost'), src.indexOf('export const saveApprovedClaim'));
    expect(exp).toMatch(/if \(post\.status !== "approved"\)/);
    expect(exp).toMatch(/if \(ctx\.problems\.length\) throw blocked\(ctx\.problems\);/);
  });
});

// A real 2×2 PNG, built here, and a minimal JPEG header.
function png(): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Uint8Array) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); td.copy(out, 4); out.writeUInt32BE(crc(td), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]));
}
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x03, 0x00, 0xff, 0xd9]);
function pngChunks(b: Uint8Array) {
  const out: { type: string; ok: boolean }[] = [];
  const buf = Buffer.from(b);
  let at = 8;
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const data = buf.subarray(at + 4, at + 8 + len);
    let c = 0xffffffff;
    for (const x of data) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    out.push({ type, ok: ((c ^ 0xffffffff) >>> 0) === buf.readUInt32BE(at + 8 + len) });
    at += 12 + len;
  }
  return out;
}

describe('(acceptance) exported influencer content includes the disclosure', () => {
  const disclosure = R.disclosureLine(influencer, null, null);
  const xmp = X.disclosureXmp({ disclosure, title: 'Nia Nova · Instagram' });
  it('the caption starts with the AI disclosure, where a "more" cut can\'t hide it', () => {
    expect(R.captionWithDisclosure(influencer, lifestyle)).toBe('AI-generated: Nia Nova is a virtual influencer, not a real person.\n\nSaturday at Kensington Market.');
    const product = { id: 'pr1', name: 'Shea Butter Bar', relationship: 'partner', owner_name: 'Golden Touch Cosmetics' };
    expect(R.captionWithDisclosure(influencer, { caption: 'Market haul.' }, product, { name: 'GT' }).split('\n')[0]).toBe('Ad · Paid partnership with Golden Touch Cosmetics. AI-generated: Nia Nova is a virtual influencer, not a real person.');
  });
  it('a PNG gets the disclosure as XMP (IPTC digital source type: trained algorithmic media), and stays a valid PNG', () => {
    const out = X.addPngXmp(png(), xmp);
    const chunks = pngChunks(out);
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'iTXt', 'IDAT', 'IEND']);
    expect(chunks.every((c) => c.ok)).toBe(true);
    const meta = X.readXmp(out);
    expect(meta).toContain('Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"');
    expect(meta).toContain(disclosure);
    // Writing it again replaces it rather than stacking copies.
    expect(pngChunks(X.addPngXmp(out, xmp)).filter((c) => c.type === 'iTXt')).toHaveLength(1);
  });
  it('a JPEG gets it in an APP1 segment after the start marker, keeping its other segments', () => {
    const out = X.addJpegXmp(jpeg(), xmp);
    expect([...out.slice(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]); // JFIF stays first
    const at = Buffer.from(out).indexOf('http://ns.adobe.com/xap/1.0/\0');
    expect(out[at - 4]).toBe(0xff);
    expect(out[at - 3]).toBe(0xe1);
    expect(X.readXmp(out)).toContain('trainedAlgorithmicMedia');
    expect([...out.slice(-2)]).toEqual([0xff, 0xd9]);
    expect(Buffer.from(X.addJpegXmp(out, xmp)).toString('latin1').split('x:xmpmeta xmlns').length - 1).toBe(1);
  });
  it('other formats are refused rather than exported without the disclosure', () => {
    expect(() => X.addDisclosure(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), xmp)).toThrow('Only PNG and JPEG');
  });
  it('the disclosure text is escaped inside the XML', () => {
    expect(X.disclosureXmp({ disclosure: 'AI <b>&</b> "quotes"' })).toContain('AI &lt;b&gt;&amp;&lt;/b&gt; &quot;quotes&quot;');
  });
  it('the export server function writes the disclosure into every file and the caption', () => {
    const src = readFileSync(new URL('../../../src/lib/influencer-fns.js', import.meta.url), 'utf8');
    const exp = src.slice(src.indexOf('export const exportInfluencerPost'), src.indexOf('export const saveApprovedClaim'));
    expect(exp).toMatch(/out = addDisclosure\(buf, disclosureXmp\(\{ disclosure,/);
    expect(exp).toMatch(/base64: btoa\(bin\), caption: captionWithDisclosure\(/);
  });
});

describe('the disclosure is on by default and can\'t be switched off', () => {
  it('the label must say plainly that the influencer is AI-generated or virtual', () => {
    expect(R.labelProblem(R.defaultLabel('Nia'))).toBeNull();
    expect(R.labelProblem('Virtual creator · #AI')).toBeNull();
    expect(R.labelProblem('')).toMatch(/can't be empty/);
    expect(R.labelProblem('Just vibes ✨')).toMatch(/must say plainly/);
    expect(R.labelProblem('Brought to you by AIDA')).toMatch(/must say plainly/);
  });
  it('an empty label falls back to the default when saved', () => {
    expect(R.cleanInfluencer({ name: ' Nia Nova ', disclosure_label: '  ', content_pillars: ['Markets', 'markets', ' Skincare '] })).toMatchObject({ name: 'Nia Nova', disclosure_label: R.defaultLabel('Nia Nova'), content_pillars: ['Markets', 'Skincare'] });
  });
});

describe('no fabricated endorsements; claims come from the brand\'s approved, evidenced claims', () => {
  const claim = { id: 'cl1', brand_id: 'b1', claim_text: 'Made with 100% cold-pressed shea butter.', evidence_asset_ids: ['ev2'], approved_by: 'owner@example.com', expires_at: null };
  it('the influencer can\'t claim to have used the product', () => {
    for (const caption of ['I\'ve been using this bar for three weeks now.', 'My skin has never been softer!', 'Honestly it works for me.', 'This changed my routine, I swear by it', 'I noticed a real difference.']) {
      expect(R.endorsementProblems(caption).map((p: { code: string }) => p.code), caption).toContain('FABRICATED_ENDORSEMENT');
    }
    expect(R.endorsementProblems('Recommended by dermatologists')[0].code).toBe('FABRICATED_ENDORSEMENT');
  });
  it('product claims must be approved claims, word for word', () => {
    expect(R.endorsementProblems('Clinically proven to heal dry skin.')[0]).toMatchObject({ code: 'CLAIM_UNSUPPORTED' });
    expect(R.endorsementProblems('Now with 30% more shea.')[0]).toMatchObject({ code: 'CLAIM_UNSUPPORTED' });
    expect(R.endorsementProblems(`Saturday market haul. ${claim.claim_text} Find it at the Golden Touch stall.`, [claim])).toEqual([]);
    expect(R.endorsementProblems('Saturday market haul: the new Shea Butter Bar, wrapped in gold.')).toEqual([]);
  });
  it('a claim needs approval and evidence, and lapses when it expires', () => {
    expect(R.claimProblem(claim, NOW)).toBeNull();
    expect(R.claimProblem({ ...claim, evidence_asset_ids: [] }, NOW)).toMatch(/no evidence/);
    expect(R.claimProblem({ ...claim, expires_at: '2026-12-31T00:00:00Z' }, NOW)).toMatch(/expired/);
    expect(R.claimProblem(null, NOW)).toMatch(/isn't one of the brand's approved claims/);
  });
  it('a partner\'s product needs the owner\'s written authorization; any product needs it confirmed', () => {
    const own = { id: 'pr1', name: 'Shea Bar', relationship: 'own', brand_id: 'b1', authorized_by: 'm1', authorized_at: '2027-01-01T00:00:00Z' };
    expect(R.productProblems({ product: own, brand: { id: 'b1' }, evidence: null }, NOW)).toEqual([]);
    const partner = { ...own, relationship: 'partner', owner_name: 'Kente Co.' };
    expect(R.productProblems({ product: partner, brand: { id: 'b1' }, evidence: null }, NOW)[0].message).toBe('Attach Kente Co.\'s written authorization for Shea Bar.');
    expect(R.productProblems({ product: partner, brand: { id: 'b1' }, evidence: { status: 'ready' } }, NOW)).toEqual([]);
    expect(R.productProblems({ product: { ...own, authorized_by: null }, brand: { id: 'b1' } }, NOW)[0].message).toMatch(/^Confirm that/);
    expect(R.productProblems({ product: { ...own, expires_at: '2026-12-01T00:00:00Z' }, brand: { id: 'b1' } }, NOW)[0].message).toMatch(/expired/);
  });
  it('a product post with an authorized product, approved claims and a descriptive caption can be approved', () => {
    const product = { id: 'pr1', name: 'Shea Bar', relationship: 'own', brand_id: 'b1', authorized_by: 'm1', authorized_at: '2027-01-01T00:00:00Z' };
    const post = { ...lifestyle, kind: 'product', product_id: 'pr1', claim_ids: ['cl1'], caption: `New at the stall. ${claim.claim_text}` };
    const base = { influencer, post, product, brand: { id: 'b1', banned_terms: ['cheap'] }, claims: [claim], images: [{ asset: image, check: passed }] };
    expect(R.postProblems(base, NOW)).toEqual([]);
    expect(R.postProblems({ ...base, post: { ...post, caption: `${post.caption} I use it every day.` } }, NOW)[0].code).toBe('FABRICATED_ENDORSEMENT');
    expect(R.postProblems({ ...base, claims: [{ ...claim, brand_id: 'b2' }] }, NOW)[0].code).toBe('CLAIM_UNSUPPORTED');
    expect(R.postProblems({ ...base, post: { ...post, caption: `${post.caption} Not cheap.` } }, NOW)[0].code).toBe('BRAND_BANNED_TERM');
  });
});

describe('post images and the calendar', () => {
  it('images must be made with the influencer\'s character and pass (or be approved in) the identity check', () => {
    expect(R.imageProblem(image, passed, 'c1')).toBeNull();
    expect(R.imageProblem(image, { state: 'approved' }, 'c1')).toBeNull();
    expect(R.imageProblem(image, { state: 'review' }, 'c1')).toMatch(/identity review in Characters/);
    expect(R.imageProblem(image, null, 'c1')).toMatch(/identity review/);
    expect(R.imageProblem(image, { state: 'rejected' }, 'c1')).toMatch(/rejected/);
    expect(R.imageProblem({ ...image, provenance: { character_id: 'c9' } }, passed, 'c1')).toMatch(/wasn't made with this influencer's character/);
    expect(R.postProblems({ influencer, post: { ...lifestyle, asset_ids: [] }, images: [] }, NOW)[0].message).toMatch(/at least one image/);
  });
  it('the calendar groups posts by month in date order, undated last', () => {
    const months = R.calendarMonths([{ id: 'b', date: '2027-02-03' }, { id: 'c', date: null }, { id: 'a', date: '2027-01-20' }, { id: 'd', date: '2027-01-05' }]);
    expect(months.map((m: { label: string; posts: { id: string }[] }) => [m.label, m.posts.map((p) => p.id)])).toEqual([['January 2027', ['d', 'a']], ['February 2027', ['b']], ['No date yet', ['c']]]);
  });
  it('editing what was approved sends the post back to draft', () => {
    const p = R.cleanPost({ ...lifestyle, claim_ids: ['x'] });
    expect(p.claim_ids).toEqual([]); // claims are for product posts only
    expect(R.postChanged(p, { ...p })).toBe(false);
    expect(R.postChanged(p, { ...p, caption: 'Other' })).toBe(true);
    expect(R.postChanged(p, { ...p, asset_ids: ['g2'] })).toBe(true);
    expect(R.cleanPost({ date: '2027-02-30x', platform: 'myspace', kind: 'odd' })).toMatchObject({ date: null, platform: 'instagram', kind: 'lifestyle' });
  });
});

describe('the calendar plans; it never publishes (Section 26)', () => {
  const src = readFileSync(new URL('../../../src/lib/influencer-fns.js', import.meta.url), 'utf8');
  it('no influencer server function can reach an ad platform or publish', () => {
    expect(src).not.toMatch(/publishing|meta-|tiktok|google-|AdPublish|\.publish\(/);
  });
  it('every server function requires sign-in, validates input and checks the workspace role', () => {
    const fns = src.split('createServerFn(').slice(1);
    expect(fns.length).toBe(10);
    for (const f of fns) {
      expect(f).toMatch(/\.middleware\(\[requireUser\]\)/);
      expect(f).toMatch(/\.validator\(/);
      expect(f).toMatch(/requireWorkspaceRole\(context, data\.tenantId/);
    }
    // Who approved or authorized is recorded by membership, never by email inside the record.
    expect(src).toMatch(/authorized_by: same \? kept\.authorized_by : membership\.id/);
    expect(src).toMatch(/approved_by: data\.decision === "approved" \? membership\.id : null/);
  });
  it('the page says so', () => {
    expect(R.CALENDAR_NOTE).toBe('Studio plans posts; it never posts them. Export an approved post and post it from the account yourself, or have the account owner do it.');
  });
});
