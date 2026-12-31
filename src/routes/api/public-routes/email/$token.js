// "Stop these emails" links from notification emails. Public (under /api/public-routes/) so the link
// works without signing in; verifyCaller turns away anything that isn't shaped like a token, and the
// handler can only turn off the one membership's emails that the token names.
import { createFileRoute } from "@tanstack/react-router";
import { verifyCaller } from "@/lib/auth-middleware";
import { isWellFormedToken } from "@/lib/review-links";
import { handleUnsubscribe, unsubscribeOutage } from "@/lib/unsubscribe-page.server";
import { serviceEntities } from "@/lib/workspace.server";

const tokenOf = (request) => decodeURIComponent(new URL(request.url).pathname.split("/").pop() ?? "");
const verifyToken = ({ request }) => {
  const token = tokenOf(request);
  return isWellFormedToken(token) ? { token } : null;
};

async function respond({ request, context }) {
  let form = null;
  if (request.method === "POST") {
    if (Number(request.headers.get("content-length") ?? 0) > 2000) return new Response("Too large", { status: 413 });
    form = new URLSearchParams((await request.text()).slice(0, 2000));
  }
  let result;
  try {
    result = await handleUnsubscribe({ method: request.method, token: context.caller.token, search: new URL(request.url).searchParams, form, deps: { entities: serviceEntities(context) } });
  } catch (error) {
    console.error("unsubscribe page failed", String(error?.message ?? "").slice(0, 200));
    result = unsubscribeOutage();
  }
  return new Response(result.body, { status: result.status, headers: result.headers });
}

export const Route = createFileRoute("/api/public-routes/email/$token")({
  server: {
    middleware: [verifyCaller(verifyToken)],
    handlers: { GET: respond, POST: respond },
  },
});
