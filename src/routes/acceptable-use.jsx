// The AI Services and Acceptable Use Policy as a public page. Shows only a version published from the legal review dashboard
// (src/lib/legal-fns.js); until then it says the page isn't published.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/acceptable-use")({
  loader: () => getPublishedLegal({ data: { key: "aup" } }),
  head: () => ({ meta: [{ title: "AI Services and Acceptable Use Policy · Advarix Studio" }, { name: "description", content: "What you may and may not do with Advarix Studio's AI services." }] }),
  component: function Page() {
    return <LegalDocPage doc={Route.useLoaderData()} />;
  },
});
