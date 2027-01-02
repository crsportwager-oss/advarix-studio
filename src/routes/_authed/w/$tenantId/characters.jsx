import { createFileRoute } from "@tanstack/react-router";
import { CharactersPage } from "@/components/studio/CharactersPage";

export const Route = createFileRoute("/_authed/w/$tenantId/characters")({
  head: () => ({ meta: [{ title: "Characters · Advarix Studio" }] }),
  component: Page,
});

function Page() {
  const { tenantId } = Route.useParams();
  return <CharactersPage tenantId={tenantId} />;
}
