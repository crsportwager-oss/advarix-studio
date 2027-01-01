// The Tax Policy as a public page. Shows only a version published from the legal review dashboard
// (src/lib/legal-fns.js); until then it says the page isn't published.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/tax-policy")({
  loader: () => getPublishedLegal({ data: { key: "tax" } }),
  head: () => ({ meta: [{ title: "Tax Policy · Advarix Studio" }, { name: "description", content: "How Advarix Studio handles sales tax, GST/HST, VAT and other taxes." }] }),
  component: function Page() {
    return <LegalDocPage doc={Route.useLoaderData()} />;
  },
});
