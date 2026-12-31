import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { ConsentPanel } from "@/components/studio/ConsentPanel";
import { LicencePanel } from "@/components/studio/LicencePanel";
import { PageHeader } from "@/components/studio/parts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/_authed/w/$tenantId/rights")({
  head: () => ({ meta: [{ title: "Rights and consent · Advarix Studio" }] }),
  validateSearch: z.object({ tab: z.enum(["consent", "licences"]).catch("consent").default("consent") }),
  component: RightsPage,
});

function RightsPage() {
  const { tenantId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <>
      <PageHeader title="Rights and consent" description="Who agreed to appear or be heard in your content, and what you're allowed to do with each asset." />
      <Tabs value={tab} onValueChange={(t) => navigate({ search: { tab: t }, replace: true })}>
        <TabsList className="mb-6">
          <TabsTrigger value="consent">Consent</TabsTrigger>
          <TabsTrigger value="licences">Licences</TabsTrigger>
        </TabsList>
        <TabsContent value="consent"><ConsentPanel tenantId={tenantId} /></TabsContent>
        <TabsContent value="licences"><LicencePanel tenantId={tenantId} /></TabsContent>
      </Tabs>
    </>
  );
}
