// Public legal pages (privacy policy, terms, data deletion instructions). Deliberately anonymous: they must
// open for anyone, including Meta's, Google's and TikTok's reviewers, even when the app is Private, so they
// live under /api/public-routes/. The input is one of three fixed names, the text comes from files in
// src/content/legal/, and no data is read: every visitor gets the same page (see src/lib/legal-pages.js).
import { createFileRoute } from "@tanstack/react-router";
import { legalResponse } from "@/lib/legal-pages";

export const Route = createFileRoute("/api/public-routes/legal/$page")({
  server: { handlers: { GET: ({ request }) => legalResponse(request.url) } },
});
