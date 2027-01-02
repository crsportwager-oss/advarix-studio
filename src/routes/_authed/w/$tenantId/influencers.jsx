import { createFileRoute } from "@tanstack/react-router";
import { InfluencersPage } from "@/components/studio/InfluencersPage";

export const Route = createFileRoute("/_authed/w/$tenantId/influencers")({
  head: () => ({ meta: [{ title: "Virtual influencers · Advarix Studio" }] }),
  component: Page,
});

function Page() {
  const { tenantId } = Route.useParams();
  return <InfluencersPage tenantId={tenantId} />;
}
