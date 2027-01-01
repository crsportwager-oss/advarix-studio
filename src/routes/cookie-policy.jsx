// The Cookie Policy as a public page. Shows only a version published from the legal review dashboard
// (src/lib/legal-fns.js); until then it says the page isn't published.
import { createFileRoute } from "@tanstack/react-router";
import { LegalDocPage } from "@/components/legal/LegalDocPage";
import { getPublishedLegal } from "@/lib/legal-fns";

export const Route = createFileRoute("/cookie-policy")({
  loader: () => getPublishedLegal({ data: { key: "cookies" } }),
  head: () => ({ meta: [{ title: "Cookie Policy · Advarix Studio" }, { name: "description", content: "The cookies and similar storage Advarix Studio uses." }] }),
  component: function Page() {
    return <LegalDocPage doc={Route.useLoaderData()} />;
  },
});
