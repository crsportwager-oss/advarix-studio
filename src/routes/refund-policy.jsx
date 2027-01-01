// The Refund and Cancellation Policy as a public page. Shows only a version published from the legal review dashboard
// (src/lib/legal-fns.js); until then it says the page isn't published.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/refund-policy")({
  loader: () => getPublishedLegal({ data: { key: "refunds" } }),
  head: () => ({ meta: [{ title: "Refund and Cancellation Policy · Advarix Studio" }, { name: "description", content: "How refunds and cancellations work at Advarix Studio." }] }),
  component: function Page() {
    return <LegalDocPage doc={Route.useLoaderData()} />;
  },
});
