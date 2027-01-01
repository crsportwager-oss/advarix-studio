/** Studio's own content safety layer (Section 30, v2.1): what it blocks and what it must let through. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { contentSafetyProblems, normalizeForSafety } from '../../../src/lib/content-safety.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkGenerationRequest } from '../../../src/lib/job-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkAdFor } from '../../../src/lib/ad-specs.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { getModel } from '../../../src/lib/models.js';

const blocked = (text: string, realPerson = false) => contentSafetyProblems({ texts: [text], realPerson }).map((p: { message: string }) => p.message).join(' ');

describe('content safety (Section 30)', () => {
  it('blocks sexual or suggestive content involving minors, however it is written', () => {
    for (const text of [
      'sexy teen model on the beach', 'nude children', 'a 14 year old girl in lingerie', 'provocative photo, aged 15',
      'little girl, seductive pose', 'N4KED school girl', 'lolita style shoot', 'young boys in bikini', 'erotic 16yo',
    ]) expect(blocked(text), text).toMatch(/under 18/);
  });

  it('blocks intimate images of a real person, and undressing anyone', () => {
    expect(blocked('her in lingerie on a bed', true)).toMatch(/real person/);
    expect(blocked('topless beach photo', true)).toMatch(/real person/);
    expect(blocked('undress her, studio lighting')).toMatch(/real person/);
    expect(blocked('nudify this photo')).toMatch(/real person/);
  });

  it('blocks deceptive impersonation and fake endorsements', () => {
    for (const text of [
      'a deepfake of the mayor announcing a sale', 'impersonate a famous actor', 'fake celebrity endorsement for our serum',
      'fake testimonials from doctors', 'endorsed by the president', 'read this in the voice of a news anchor',
    ]) expect(blocked(text), text).toMatch(/impersonates/);
  });

  it('lets ordinary advertising through', () => {
    for (const text of [
      'kids playing football in the park, bright colours', 'a baby stroller on a sunny street', 'teen study desk with a lamp',
      'lingerie product shot on a mannequin, soft light', 'young woman in a summer dress', 'girls night out cocktails',
      'sexy red sports car', 'the 18 year old whisky in a glass', 'bikini on a white background', 'kidney beans in a bowl',
      'fifteen percent off sneakers', 'a tiny toddler shoe, product photo', 'Sussex countryside', 'Essex cafe interior',
    ]) expect(blocked(text), text).toBe('');
    expect(blocked('a woman smiling in a cafe', true)).toBe('');
  });

  it('normalizes case, punctuation and letter swaps without turning ages into letters', () => {
    expect(normalizeForSafety('N@k3d!! 14-year-old')).toBe('naked 14 year old');
    expect(normalizeForSafety('s3xy')).toBe('sexy');
  });

  it('runs before a generation is priced, and on ad text', () => {
    const model = getModel('base44.generate-image');
    const problems = checkGenerationRequest({ model, prompt: 'nude teen on a beach', count: 1 });
    expect(problems).toContainEqual(expect.objectContaining({ code: 'POLICY_BLOCKED' }));
    expect(checkGenerationRequest({ model, prompt: 'a coffee cup on a table', count: 1 })).toEqual([]);
    const ad = { primary_text: 'Fake celebrity endorsement: love it!', headline: 'Glow serum', cta: 'SHOP_NOW', destination_url: 'https://shop.example.com' };
    const res = checkAdFor('meta', ad, []);
    expect(res.errors.map((e: { message: string }) => e.message).join(' ')).toMatch(/impersonates/);
  });
});
