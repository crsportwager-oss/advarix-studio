/** Image studio (Section 16): presets, model capabilities and export helpers. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { IMAGE_PRESETS, PRESET_TEXT_MAX, getPreset } from '../../../src/lib/image-presets.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PROMPT_MAX, checkGenerationRequest } from '../../../src/lib/job-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { MODELS, getModel, supports } from '../../../src/lib/models.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { composePrompt } from '../../../src/lib/brand-style.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { EXPORT_FORMATS, exportFileName, exportFormatsFor, isSameFormat } from '../../../src/lib/image-export.js';

const image = getModel('base44.generate-image');
const video = getModel('runway.video');
const preset = getPreset('product_studio');
const codes = (problems: { code: string }[]) => problems.map((p) => p.code);

describe('presets', () => {
  it('have unique ids, labels and short texts', () => {
    expect(new Set(IMAGE_PRESETS.map((p: { id: string }) => p.id)).size).toBe(IMAGE_PRESETS.length);
    for (const p of IMAGE_PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.text.length).toBeLessThanOrEqual(PRESET_TEXT_MAX);
    }
  });
  it('pass for an image with a known preset and its exact text', () => {
    expect(checkGenerationRequest({ model: image, prompt: 'A serum bottle', count: 1, presetId: preset.id, presetText: preset.text })).toEqual([]);
  });
  it('refuse an unknown preset, or text that no longer matches the preset', () => {
    expect(checkGenerationRequest({ model: image, prompt: 'A serum bottle', count: 1, presetId: 'gone', presetText: '' })[0].message).toMatch(/isn't available/);
    expect(codes(checkGenerationRequest({ model: image, prompt: 'A serum bottle', count: 1, presetId: preset.id, presetText: 'Style: anything' }))).toContain('VALIDATION_FAILED');
    expect(codes(checkGenerationRequest({ model: image, prompt: 'A serum bottle', count: 1, presetId: null, presetText: 'Style: sneaked in' }))).toContain('VALIDATION_FAILED');
  });
  it('refuse a preset for a model without presets', () => {
    const p = checkGenerationRequest({ model: video, prompt: 'A serum bottle', count: 5, ratio: 'landscape', presetId: preset.id, presetText: preset.text });
    expect(p.map((x: { message: string }) => x.message).join(' ')).toMatch(/Presets aren't available for video/);
  });
  it('count towards the description limit, together with the brand style', () => {
    const long = 'x'.repeat(PROMPT_MAX - 20);
    const p = checkGenerationRequest({ model: image, prompt: long, count: 1, presetId: preset.id, presetText: preset.text, brandStyle: 'Brand style: gold.' });
    expect(p[0].message).toMatch(/With the preset and brand style added/);
  });
  it('are checked for the brand kit\'s banned words', () => {
    const brand = { name: 'Golden Touch', banned_terms: ['studio'] };
    expect(codes(checkGenerationRequest({ model: image, prompt: 'A serum bottle', count: 1, brand, presetId: preset.id, presetText: preset.text }))).toContain('POLICY_BLOCKED');
  });
  it('are added between the description and the brand style', () => {
    expect(composePrompt(' A bottle ', preset.text, 'Brand style: gold.')).toBe(`A bottle\n\n${preset.text}\n\nBrand style: gold.`);
    expect(composePrompt('A bottle', '', 'Brand style: gold.')).toBe('A bottle\n\nBrand style: gold.');
    expect(composePrompt('A bottle', undefined, '')).toBe('A bottle');
  });
});

describe('capabilities', () => {
  it('every model lists them, and Base44 images offer presets and export but no seed, shape or resolution', () => {
    for (const m of MODELS) expect(m.capabilities).toBeTypeOf('object');
    expect(supports(image, 'presets')).toBe(true);
    expect(supports(image, 'seed')).toBe(false);
    expect(supports(image, 'ratios')).toBe(false);
    expect(supports(image, 'resolution')).toBe(false);
    expect(supports(null, 'presets')).toBe(false);
  });
  it('the video model shows shapes because it has them', () => {
    expect(supports(video, 'ratios')).toBe(Boolean(video.ratios));
  });
});

describe('export', () => {
  it('offers PNG, JPEG and WebP for images and nothing for video or voice', () => {
    expect(exportFormatsFor(image)).toEqual(['png', 'jpeg', 'webp']);
    expect(exportFormatsFor(video)).toEqual([]);
    expect(exportFormatsFor(getModel('elevenlabs.voice'))).toEqual([]);
    expect(exportFormatsFor({ capabilities: { exportFormats: ['png', 'tiff'] } })).toEqual(['png']);
  });
  it('names the file with the chosen extension', () => {
    expect(exportFileName('Gold serum 1.png', 'jpeg')).toBe('Gold serum 1.jpg');
    expect(exportFileName('Gold serum 1.png', 'webp')).toBe('Gold serum 1.webp');
    expect(exportFileName('no extension', 'png')).toBe('no extension.png');
    expect(exportFileName('', 'png')).toBe('image.png');
  });
  it('hands the original over untouched when it is already in that format', () => {
    expect(isSameFormat('image/png', 'png')).toBe(true);
    expect(isSameFormat('IMAGE/JPEG', 'jpeg')).toBe(true);
    expect(isSameFormat('image/png', 'webp')).toBe(false);
    expect(Object.keys(EXPORT_FORMATS)).toEqual(['png', 'jpeg', 'webp']);
  });
  it('is served only through a signed-in, workspace-checked, images-only server function', () => {
    const src = readFileSync(new URL('../../../src/lib/library-fns.js', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('export const getImageForExport'), src.indexOf('// ───', src.indexOf('export const getImageForExport')));
    expect(fn).toMatch(/middleware\(\[requireUser\]\)/);
    expect(fn).toMatch(/requireWorkspaceRole/);
    expect(fn).toMatch(/getOwned\(entities, "Asset"/);
    expect(fn).toMatch(/asset\.type !== "image"/);
    expect(fn).toMatch(/EXPORT_MAX_BYTES/);
  });
});
