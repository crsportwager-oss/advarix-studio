// Public legal pages (privacy policy, terms, data deletion instructions). Deliberately anonymous: they must
// open for anyone, including Meta's, Google's and TikTok's reviewers, even when the app is Private, so they
// live under /api/public-routes/. The input is one of three fixed names, the text comes from files in
// src/content/legal/, and no data is read: every visitor gets the same page.
import { createFileRoute } from "@tanstack/react-router";
import { LEGAL_PAGES, legalPageHtml } from "@/lib/legal-pages";

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=300",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function respond({ request }) {
  const page = new URL(request.url).pathname.split("/").filter(Boolean).pop() ?? "";
  if (!Object.hasOwn(LEGAL_PAGES, page)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(legalPageHtml(page), { status: 200, headers: HEADERS });
}

export const Route = createFileRoute("/api/public-routes/legal/$page")({
  server: { handlers: { GET: respond } },
});
