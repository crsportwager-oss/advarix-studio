/** The public legal pages: safe rendering, the unpublished state, and the anonymous route. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { LEGAL_PAGES, isPublished, legalPageHtml, legalResponse, legalUrl, renderLegalText } from '../../../src/lib/legal-pages.js';

describe('legal pages', () => {
  it('renders headings, paragraphs, lists and bold, and never HTML from the text', () => {
    const html = renderLegalText('# Title\n\nOne line\nsame paragraph.\n\n## Part\n- a **bold** item\n- <script>alert(1)</script>\n\nAfter <b>x</b> & "y"');
    expect(html).toBe([
      '<h1>Title</h1>', '<p>One line same paragraph.</p>', '<h2>Part</h2>',
      '<ul><li>a <strong>bold</strong> item</li><li>&lt;script&gt;alert(1)&lt;/script&gt;</li></ul>',
      '<p>After &lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;</p>',
    ].join('\n'));
  });

  it('renders tables, https links and heading anchors, and nothing unsafe from them', () => {
    const html = renderLegalText('## Deleting your data {#data-deletion}\n\n| Platform | What |\n| --- | --- |\n| **Meta** | a & b |\n| TikTok | <i>x</i> |\nAfter.\n\nSee [the policy](https://developers.google.com/terms/api-services-user-data-policy).\n[bad](javascript:alert(1)) [quote](https://x.example/"onmouseover="a)\n## Bad id {#"x"}');
    expect(html).toContain('<h2 id="data-deletion">Deleting your data</h2>');
    expect(html).toContain('<div class="legal-table"><table><thead><tr><th scope="col">Platform</th><th scope="col">What</th></tr></thead><tbody><tr><td><strong>Meta</strong></td><td>a &amp; b</td></tr><tr><td>TikTok</td><td>&lt;i&gt;x&lt;/i&gt;</td></tr></tbody></table></div>\n<p>After.</p>');
    expect(html).toContain('<a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer">the policy</a>');
    expect(html).not.toContain('href="javascript');
    expect(html).not.toMatch(/href="[^"]*"onmouseover/);
    expect(html).toContain('<h2>Bad id {#&quot;x&quot;}</h2>');
  });

  it('anchors the privacy policy\'s deletion section at #data-deletion, once', () => {
    const html = renderLegalText(LEGAL_PAGES.privacy.raw);
    expect(html.match(/id="data-deletion"/g)).toHaveLength(1);
    expect(html).toContain('<h2 id="data-deletion">Deleting your data</h2>');
    expect(html).not.toContain('{#');
  });

  it('treats a file holding only the placeholder note as unpublished, and says so on the page', () => {
    expect(isPublished('<!-- Not published yet. -->\n')).toBe(false);
    expect(isPublished('<!-- note -->\nOur policy.')).toBe(true);
    expect(isPublished(LEGAL_PAGES.terms.raw)).toBe(false);
    const html = legalPageHtml('terms');
    expect(html).toContain("hasn't been published yet.");
    expect(html).not.toContain('Replace this whole file');
  });

  it("publishes the owner's privacy policy, with the details the platform reviews look for", () => {
    expect(isPublished(LEGAL_PAGES.privacy.raw)).toBe(true);
    const html = legalPageHtml('privacy');
    expect(html).toContain('<h1>Advarix Studio Privacy Policy</h1>');
    for (const needed of ['Effective date: January 1, 2027', 'Limited Use requirements', 'Deleting your data', 'customerservice@advarixtechnologies.com', 'We do not collect your passwords']) expect(html).toContain(needed);
    // The in-app steps match Studio's real screens.
    expect(html).toContain('open Your account and choose Delete my account');
    expect(html).not.toContain('Settings &gt; Account &gt; Delete account');
  });

  it('publishes the data deletion page now, with links to the other pages', () => {
    expect(isPublished(LEGAL_PAGES['data-deletion'].raw)).toBe(true);
    const html = legalPageHtml('data-deletion');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>Deleting your data from Advarix Studio</h1>');
    expect(html).toContain('<strong>Delete my account</strong>');
    expect(html).toContain('within <strong>7 days</strong>');
    expect(html).toContain('href="/api/public-routes/legal/privacy"');
    expect(html).toContain('href="/api/public-routes/legal/terms"');
    expect(legalUrl('https://studio.example/', 'terms')).toBe('https://studio.example/api/public-routes/legal/terms');
  });

  it('serves the three pages anonymously with safe headers, and nothing else', async () => {
    const res = legalResponse('https://studio.example/api/public-routes/legal/data-deletion');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
    for (const bad of ['constructor', '__proto__', 'toString', '..%2Fsecrets', 'nope']) {
      expect(legalResponse(`https://studio.example/api/public-routes/legal/${bad}`).status).toBe(404);
    }
    // The route reads only published legal text, with the visitor's anonymous client: no service role, no login.
    const route = readFileSync(new URL('../../../src/routes/api/public-routes/legal/$page.js', import.meta.url), 'utf8');
    expect(route).toContain('legalResponse(request.url, await published(context, legalPageName(request.url)))');
    expect(route).toContain('context.getBase44().entities.LegalPublication.filter');
    expect(route).not.toMatch(/asServiceRole|serviceEntities|verifyCaller|\.create\(|\.update\(/);
    // A published text replaces the bundled one, still rendered safely.
    expect(legalPageHtml('terms', '# Terms\n\nPublished <b>text</b>')).toContain('<p>Published &lt;b&gt;text&lt;/b&gt;</p>');
  });
});
