/** Brand style added to image descriptions (Section 31). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { IMAGE_STYLE_MAX, brandStyleText, composePrompt } from '../../../src/lib/brand-style.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PROMPT_MAX, checkGenerationRequest } from '../../../src/lib/job-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { getModel } from '../../../src/lib/models.js';

const model = getModel('base44.generate-image');
const brand = { name: 'Golden Touch', image_style: '  Soft natural light,\n warm neutral backgrounds.  ', colours: ['#d4af37', '#D4AF37', 'gold', '#1a1a1a'], banned_terms: ['cheap'] };

describe('brand style text', () => {
  it('adds the image style and valid colours, once each', () => {
    expect(brandStyleText(brand)).toBe('Brand style: Soft natural light, warm neutral backgrounds. Use the brand colour palette #D4AF37, #1A1A1A.');
  });
  it('is empty without a brand, style or colours', () => {
    expect(brandStyleText(null)).toBe('');
    expect(brandStyleText({ name: 'x', image_style: '   ', colours: ['red'] })).toBe('');
    expect(brandStyleText({ name: 'x', colours: ['#000000'] })).toBe('Use the brand colour palette #000000.');
  });
  it('caps the style length and joins it after the description', () => {
    expect(brandStyleText({ image_style: 'a'.repeat(900) }).length).toBeLessThan(IMAGE_STYLE_MAX + 20);
    expect(composePrompt(' A serum bottle ', 'Brand style: x.')).toBe('A serum bottle\n\nBrand style: x.');
    expect(composePrompt('A serum bottle', '')).toBe('A serum bottle');
  });
});

describe('checks with the brand style', () => {
  it('blocks a banned term in the added style, not only in the description', () => {
    const style = brandStyleText({ ...brand, image_style: 'cheap look' });
    const problems = checkGenerationRequest({ model, prompt: 'A serum bottle', count: 1, brand, brandStyle: style });
    expect(problems.map((p: { code: string }) => p.code)).toContain('POLICY_BLOCKED');
  });
  it('keeps the combined description within the model limit', () => {
    const style = brandStyleText(brand);
    const long = 'x'.repeat(PROMPT_MAX - 5);
    expect(checkGenerationRequest({ model, prompt: long, count: 1, brand, brandStyle: style })[0].message).toMatch(/With the brand style added/);
    expect(checkGenerationRequest({ model, prompt: long, count: 1, brand, brandStyle: '' })).toEqual([]);
  });
  it('sends the image service the composed description and saves what was added', () => {
    const src = readFileSync('../../src/lib/job-fns.js', 'utf8');
    expect(src).toContain('prompt: composePrompt(gen.prompt, gen.brand_style)');
    expect(src).toContain('brand_style: brandStyle');
    expect(readFileSync('../../base44/entities/Generation.jsonc', 'utf8')).toContain('"brand_style"');
  });
});
