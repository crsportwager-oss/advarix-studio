import { createFileRoute } from "@tanstack/react-router";
import { AssetLibrary } from "@/components/studio/AssetLibrary";
import { PageHeader } from "@/components/studio/parts";

export const Route = createFileRoute("/_authed/w/$tenantId/assets")({
  head: () => ({ meta: [{ title: "Assets · Advarix Studio" }] }),
  component: AssetsPage,
});

function AssetsPage() {
  const { tenantId } = Route.useParams();
  return (
    <>
      <PageHeader title="Assets" description="Every logo, photo, video, recording and font in this workspace. Files are private and only open through links that expire." />
      <AssetLibrary tenantId={tenantId} />
    </>
  );
}
