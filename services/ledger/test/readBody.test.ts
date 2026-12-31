/** Public routes never hold an oversized body in memory. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { readCapped } from '../../../src/lib/read-body.js';

function streamed(parts: string[], headers: Record<string, string> = {}) {
  let pulled = 0;
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ pull(c) { if (pulled < parts.length) c.enqueue(enc.encode(parts[pulled++]!)); else c.close(); } });
  const req = new Request('https://x.example/', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);
  return { req, pulled: () => pulled };
}

describe('readCapped', () => {
  it('reads a small body', async () => {
    expect(await readCapped(new Request('https://x.example/', { method: 'POST', body: 'a=1&b=2' }), 100)).toBe('a=1&b=2');
  });
  it('refuses a declared size over the limit without reading', async () => {
    const { req, pulled } = streamed(['x'], { 'content-length': '5000' });
    expect(await readCapped(req, 100)).toBeNull();
    expect(pulled()).toBeLessThanOrEqual(1); // a stream fetches its first chunk by itself
  });
  it('stops reading an undeclared body once it passes the limit', async () => {
    const { req, pulled } = streamed(Array.from({ length: 1000 }, () => 'x'.repeat(50)));
    expect(await readCapped(req, 120)).toBeNull();
    expect(pulled()).toBeLessThan(10);
  });
  it('keeps multi-byte characters split across chunks whole', async () => {
    const { req } = streamed(['caf', 'é ✓']);
    expect(await readCapped(req, 100)).toBe('café ✓');
  });
  it('is used by both public form routes', () => {
    for (const f of ['review', 'email']) {
      const src = readFileSync(`../../src/routes/api/public-routes/${f}/$token.js`, 'utf8');
      expect(src).toContain('readCapped(request');
      expect(src).not.toContain('request.text()');
    }
  });
});
