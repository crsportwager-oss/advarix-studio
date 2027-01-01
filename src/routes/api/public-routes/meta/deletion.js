// Meta's data deletion callback (set as the "Data deletion callback URL" in the Meta app's Basic settings,
// docs/META_SETUP.md). Public because Meta has no Base44 login; verifyCaller accepts only a signed_request
// signed with META_APP_SECRET, so the service role below is reached only by Meta. The reply is what Meta
// asks for: a status page address and a confirmation code. It never echoes the request.
import { createFileRoute } from "@tanstack/react-router";
import { verifyCaller } from "@/lib/auth-middleware";
import { deletionStatusUrl } from "@/lib/meta-deletion";
import { receiveMetaDeletion, verifyMetaDeletion } from "@/lib/meta-deletion.server";
import { readAppUrl } from "@/lib/notify.server";
import { serviceEntities } from "@/lib/workspace.server";

async function receive({ context }) {
  try {
    const { code } = await receiveMetaDeletion({ entities: serviceEntities(context), userId: context.caller.userId });
    return Response.json({ url: deletionStatusUrl(readAppUrl(), code), confirmation_code: code });
  } catch (error) {
    console.error("meta data deletion request failed", String(error?.message ?? "").slice(0, 200));
    return Response.json({ error: "Try again later" }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/public-routes/meta/deletion")({
  server: {
    middleware: [verifyCaller(verifyMetaDeletion)],
    handlers: { POST: receive },
  },
});
