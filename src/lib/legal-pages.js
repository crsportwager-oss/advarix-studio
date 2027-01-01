// The public legal pages: the privacy policy, the terms and the data deletion instructions that Meta,
// Google and TikTok ask for before approving an app. Their text lives in src/content/legal/ as plain files,
// so serving them reads no data. The owner's texts are added to those files; this code never writes terms.
import dataDeletion from "@/content/legal/data-deletion.md?raw";
import privacy from "@/content/legal/privacy.md?raw";
import terms from "@/content/legal/terms.md?raw";

export const LEGAL_PAGES = {
  privacy: { title: "Privacy policy", raw: privacy },
  terms: { title: "Terms of service", raw: terms },
  "data-deletion": { title: "Deleting your data", raw: dataDeletion },
};
export const LEGAL_PATH = "/api/public-routes/legal";
/** The privacy policy as a site page. It opens without signing in only while the app is Public (see DECISIONS.md). */
export const PRIVACY_PAGE = "/privacy";
export const legalUrl = (appUrl, page) => `${String(appUrl ?? "").replace(/\/$/, "")}${LEGAL_PATH}/${page}`;

const stripComments = (raw) => String(raw ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();
/** A page is published once its file holds text, not only the placeholder note. */
export const isPublished = (raw) => stripComments(raw).length > 0;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Bold (**text**) and https links ([text](https://...)) only, applied after escaping, so the text can't add
// HTML of its own: quotes are already escaped, so a link can't leave its href.
const inline = (s) => escapeHtml(s)
  .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s()]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');

const cells = (row) => row.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isDivider = (row) => /^\|?(\s*:?-{3,}:?\s*\|)+\s*(:?-{3,}:?\s*)?\|?$/.test(row);
function tableHtml(rows) {
  const [head, ...rest] = rows;
  const body = rest.filter((r) => !isDivider(r));
  const tr = (r, tag) => `<tr>${cells(r).map((c) => `<${tag}${tag === "th" ? ' scope="col"' : ""}>${inline(c)}</${tag}>`).join("")}</tr>`;
  return `<div class="legal-table"><table><thead>${tr(head, "th")}</thead><tbody>${body.map((r) => tr(r, "td")).join("")}</tbody></table></div>`;
}

/**
 * Plain text with "# "/"## "/"### " headings, "- " lists, "| a | b |" tables and blank-line paragraphs, to
 * safe HTML. A heading ending in {#some-id} gets that id, so it can be linked (/privacy#data-deletion).
 */
export function renderLegalText(raw) {
  const out = [];
  let list = null;
  let para = [];
  let table = null;
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
    if (list) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join("")}</ul>`);
    list = null;
    if (table) out.push(tableHtml(table));
    table = null;
  };
  for (const line of stripComments(raw).split(/\r?\n/)) {
    const t = line.trim();
    if (table && !t.startsWith("|")) { out.push(tableHtml(table)); table = null; }
    const h = /^(#{1,3})\s+(.+?)(?:\s+\{#([a-z0-9-]+)\})?$/.exec(t);
    if (!t) flush();
    else if (t.startsWith("|")) { if (!table) flush(); (table ??= []).push(t); }
    else if (h) { flush(); out.push(`<h${h[1].length}${h[3] ? ` id="${h[3]}"` : ""}>${inline(h[2])}</h${h[1].length}>`); }
    else if (/^[-*]\s+/.test(t)) { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } (list ??= []).push(t.replace(/^[-*]\s+/, "")); }
    else { if (list) { out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join("")}</ul>`); list = null; } para.push(t); }
  }
  flush();
  return out.join("\n");
}

const others = (page) => Object.entries(LEGAL_PAGES).filter(([k]) => k !== page).map(([k, v]) => `<a href="${LEGAL_PATH}/${k}">${escapeHtml(v.title)}</a>`).join(" · ");

/** The whole HTML page, the same for every visitor. */
export function legalPageHtml(page, raw = LEGAL_PAGES[page].raw) {
  const p = LEGAL_PAGES[page];
  const body = isPublished(raw)
    ? renderLegalText(raw)
    : `<h1>${escapeHtml(p.title)}</h1>\n<p>The ${escapeHtml(p.title.toLowerCase())} hasn't been published yet.</p>`;
  const h1 = /^<h1>/.test(body) ? "" : `<h1>${escapeHtml(p.title)}</h1>\n`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(p.title)} · Advarix Studio</title>
<style>
body{margin:0;background:#0b0d12;color:#e7e9ee;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:3rem 1.5rem}
h1{font-size:1.9rem;line-height:1.25;margin:0 0 1.5rem}h2{font-size:1.25rem;margin:2rem 0 .5rem}h3{font-size:1.05rem;margin:1.5rem 0 .5rem}
a{color:#67e8f9}ul{padding-left:1.25rem}li{margin:.25rem 0}h2,h3{scroll-margin-top:1rem}
.legal-table{overflow-x:auto;margin:1rem 0}table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{border:1px solid #262a33;padding:.5rem .75rem;text-align:left;vertical-align:top}th{background:#151821}
footer{margin-top:3rem;padding-top:1rem;border-top:1px solid #262a33;font-size:.875rem;color:#9aa1ad}
</style>
</head>
<body>
<main>
<p><a href="/">Advarix Studio</a></p>
${h1}${body}
<footer>${others(page)}</footer>
</main>
</body>
</html>`;
}

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=300",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** The answer for a request to /api/public-routes/legal/<page>: one of the three pages, or 404. */
export function legalResponse(requestUrl, published = null) {
  const page = legalPageName(requestUrl);
  if (!Object.hasOwn(LEGAL_PAGES, page)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(legalPageHtml(page, published ?? LEGAL_PAGES[page].raw), { status: 200, headers: HEADERS });
}
export const legalPageName = (requestUrl) => new URL(requestUrl).pathname.split("/").filter(Boolean).pop() ?? "";
/** The legal review dashboard's document for each of these pages (data-deletion has none: it's instructions). */
export const PAGE_DOCUMENT = { privacy: "privacy", terms: "terms" };
