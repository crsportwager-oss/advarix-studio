// Public legal pages (privacy policy, terms, data deletion instructions). Deliberately anonymous: they must
// open for anyone, including Meta's, Google's and TikTok's reviewers, even when the app is Private, so they
// live under /api/public-routes/. The input is one of three fixed names. The privacy policy and terms show
// the version published from the legal review dashboard, read with the visitor's own anonymous client
// (LegalPublication is readable by anyone and holds only published text; no service role); otherwise the
// text bundled in src/content/legal/. Every visitor gets the same page (see src/lib/legal-pages.js).
import { createFileRoute } from "@tanstack/react-router";
import { PAGE_DOCUMENT, legalPageName, legalResponse } from "@/lib/legal-pages";

async function published(context, page) {
  const key = PAGE_DOCUMENT[page];
  if (!key) return null;
  try {
    const [row] = await context.getBase44().entities.LegalPublication.filter({ document_key: key }, "-published_at", 1);
    return row?.body ?? null;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/public-routes/legal/$page")({
  server: { handlers: { GET: async ({ request, context }) => legalResponse(request.url, await published(context, legalPageName(request.url))) } },
});
