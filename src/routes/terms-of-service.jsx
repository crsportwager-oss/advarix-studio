// The Terms of Service as a public page. Shows only a version published from the legal review dashboard
// (src/lib/legal-fns.js); until then it says the page isn't published.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/terms-of-service")({
  loader: () => getPublishedLegal({ data: { key: "terms" } }),
  head: () => ({ meta: [{ title: "Terms of Service · Advarix Studio" }, { name: "description", content: "The terms for using Advarix Studio." }] }),
  component: function Page() {
    return <LegalDocPage doc={Route.useLoaderData()} />;
  },
});
