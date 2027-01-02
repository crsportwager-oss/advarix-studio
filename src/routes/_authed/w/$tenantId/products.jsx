import { createFileRoute } from "@tanstack/react-router";
import { ProductsPage } from "@/components/studio/ProductsPage";

export const Route = createFileRoute("/_authed/w/$tenantId/products")({
  head: () => ({ meta: [{ title: "Products · Advarix Studio" }] }),
  component: Page,
});

function Page() {
  const { tenantId } = Route.useParams();
  return <ProductsPage tenantId={tenantId} />;
}
