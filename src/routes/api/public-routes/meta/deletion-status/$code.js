// The status page for a Meta data deletion request. Public: the person opens it from Facebook without a
// Studio login, even while the app is Private. The confirmation code is the proof (100 random bits):
// verifyCaller turns away anything not shaped like one, and the page shows only that request's status.
import { createFileRoute } from "@tanstack/react-router";
import { verifyCaller } from "@/lib/auth-middleware";
import { deletionStatusHtml, isWellFormedCode } from "@/lib/meta-deletion";
import { deletionRequestByCode } from "@/lib/meta-deletion.server";
import { serviceEntities } from "@/lib/workspace.server";

const codeOf = (request) => new URL(request.url).pathname.split("/").pop() ?? "";
const verify = ({ request }) => (isWellFormedCode(codeOf(request)) ? { code: codeOf(request) } : null);

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

async function show({ context }) {
  const { code } = context.caller;
  const record = await deletionRequestByCode({ entities: serviceEntities(context), code }).catch(() => undefined);
  if (record === undefined) return new Response("Try again later", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(deletionStatusHtml(code, record), { status: record ? 200 : 404, headers: HEADERS });
}

export const Route = createFileRoute("/api/public-routes/meta/deletion-status/$code")({
  server: {
    middleware: [verifyCaller(verify)],
    handlers: { GET: show },
  },
});
