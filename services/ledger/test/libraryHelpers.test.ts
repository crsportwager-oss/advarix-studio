/** Helpers behind the asset library and briefs (src/lib/file-types.js, src/lib/brand-check.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript modules from the Base44 app
import { cleanFileName, detectFileType, formatBytes, sha256Hex } from '../../../src/lib/file-types.js';
// @ts-expect-error plain JavaScript modules from the Base44 app
import { findBannedTerms } from '../../../src/lib/brand-check.js';

const head = (...parts: Array<number[] | string>) => {
  const bytes: number[] = [];
  for (const p of parts) bytes.push(...(typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p));
  while (bytes.length < 64) bytes.push(0);
  return new Uint8Array(bytes);
};

describe('detectFileType', () => {
  it.each([
    ['png', head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png'],
    ['jpeg', head([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    ['gif', head('GIF89a'), 'image/gif'],
    ['webp', head('RIFF', [1, 2, 3, 4], 'WEBP'), 'image/webp'],
    ['wav', head('RIFF', [1, 2, 3, 4], 'WAVE'), 'audio/wav'],
    ['mp4', head([0, 0, 0, 0x20], 'ftypisom'), 'video/mp4'],
    ['mov', head([0, 0, 0, 0x14], 'ftypqt  '), 'video/quicktime'],
    ['m4a', head([0, 0, 0, 0x20], 'ftypM4A '), 'audio/mp4'],
    ['webm', head([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm'],
    ['mp3', head('ID3'), 'audio/mpeg'],
    ['woff2', head('wOF2'), 'font/woff2'],
  ])('recognises %s from its bytes', (_n, bytes, mime) => {
    expect(detectFileType(bytes)?.mime).toBe(mime);
  });

  it.each([
    ['SVG (can carry scripts)', head('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['HTML', head('<!DOCTYPE html>')],
    ['Windows program', head('MZ')],
    ['PDF', head('%PDF-1.7')],
    ['ZIP', head([0x50, 0x4b, 0x03, 0x04])],
    ['HEIC', head([0, 0, 0, 0x18], 'ftypheic')],
    ['too short', new Uint8Array([0x89, 0x50])],
  ])('refuses %s', (_n, bytes) => {
    expect(detectFileType(bytes)).toBeNull();
  });
});

describe('file helpers', () => {
  it('cleans file names', () => {
    expect(cleanFileName('C:\\Users\\me\\logo.png')).toBe('logo.png');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('bad\u0000name\u001f.jpg')).toBe('badname.jpg');
    expect(cleanFileName('   ')).toBe('Untitled');
    expect(cleanFileName('a'.repeat(300))).toHaveLength(200);
  });
  it('hashes and formats sizes', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('findBannedTerms', () => {
  const banned = ['miracle', 'cure', 'guaranteed results', 'C++'];
  it('finds whole words and phrases, ignoring case', () => {
    expect(findBannedTerms(['A MIRACLE serum with Guaranteed Results!'], banned)).toEqual(['miracle', 'guaranteed results']);
  });
  it('does not match inside other words', () => {
    expect(findBannedTerms(['Secure, procured, manicure'], banned)).toEqual([]);
  });
  it('handles special characters and empty input', () => {
    expect(findBannedTerms(['We love C++ code'], banned)).toEqual(['C++']);
    expect(findBannedTerms([null, ''], banned)).toEqual([]);
    expect(findBannedTerms(['cure'], [])).toEqual([]);
  });
  it('checks across several fields', () => {
    expect(findBannedTerms(['Goal text', null, 'a quick cure'], banned)).toEqual(['cure']);
  });
});
