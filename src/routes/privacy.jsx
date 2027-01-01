// The privacy policy, at /privacy. It shows the version published from the legal review dashboard; until one
// approved by counsel is published, the owner's text bundled with the app stays live (owner's decision,
// 2027-01-01). While the Base44 app is Private, reviewers use /api/public-routes/legal/privacy instead.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/privacy")({
  loader: () => getPublishedLegal({ data: { key: "privacy" } }),
  head: () => ({ meta: [{ title: "Privacy Policy · Advarix Studio" }, { name: "description", content: "What Advarix Studio collects, how it's used, and how to delete your data." }] }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return <LegalDocPage doc={Route.useLoaderData()} />;
}
