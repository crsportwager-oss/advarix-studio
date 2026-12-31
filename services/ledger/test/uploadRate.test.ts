/** Abuse brake on uploads: a rolling hourly count per workspace, generated images excluded. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { UPLOADS_PER_HOUR, uploadRateBlocked } from '../../../src/lib/file-types.js';

const now = Date.parse('2027-01-01T12:00:00Z');
const at = (minutesAgo: number, source = 'upload') => ({ created_date: new Date(now - minutesAgo * 60_000).toISOString(), provenance: { source } });

describe('upload brake', () => {
  it('allows uploads below the hourly count', () => {
    expect(uploadRateBlocked(Array.from({ length: UPLOADS_PER_HOUR - 1 }, () => at(5)), now)).toBe(false);
  });
  it('stops the next upload at the count', () => {
    expect(uploadRateBlocked(Array.from({ length: UPLOADS_PER_HOUR }, () => at(5)), now)).toBe(true);
  });
  it('counts consent evidence, but not generated images or files older than an hour', () => {
    const generated = Array.from({ length: 300 }, () => at(5, 'generated'));
    const old = Array.from({ length: 300 }, () => at(61));
    expect(uploadRateBlocked([...generated, ...old], now)).toBe(false);
    expect(uploadRateBlocked(Array.from({ length: UPLOADS_PER_HOUR }, () => at(10, 'consent_evidence')), now)).toBe(true);
  });
  it('is checked before a file is stored, and never for generated images', () => {
    const src = readFileSync('../../src/lib/uploads.server.js', 'utf8');
    expect(src.indexOf('uploadRateBlocked(recent)')).toBeGreaterThan(0);
    expect(src.indexOf('uploadRateBlocked(recent)')).toBeLessThan(src.indexOf('UploadPrivateFile'));
    expect(src).toMatch(/if \(source !== "generated"\) \{[\s\S]*?uploadRateBlocked/);
  });
});
