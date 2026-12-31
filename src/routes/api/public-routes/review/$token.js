// The outside reviewer's page for a review link (Section 39). It lives under /api/public-routes/ so
// reviewers without a login can open it even when the app is Private. The token in the URL is the
// caller's proof: verifyCaller turns away anything that isn't shaped like a token, and the handler
// then reads only the one link whose hash matches, with that link's assets and comments.
import { createFileRoute } from "@tanstack/react-router";
import { verifyCaller } from "@/lib/auth-middleware";
import { isWellFormedToken } from "@/lib/review-links";
import { handleReview, outagePage } from "@/lib/review-page.server";
import { emailSender, readAppUrl } from "@/lib/notify.server";
import { signedUrl } from "@/lib/uploads.server";
import { serviceEntities } from "@/lib/workspace.server";

const tokenOf = (request) => decodeURIComponent(new URL(request.url).pathname.split("/").pop() ?? "");
const verifyToken = ({ request }) => {
  const token = tokenOf(request);
  return isWellFormedToken(token) ? { token } : null;
};

const MAX_FORM_BYTES = 16_000;

async function respond({ request, context }) {
  const url = new URL(request.url);
  let form = null;
  if (request.method === "POST") {
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_FORM_BYTES) return new Response("Too large", { status: 413 });
    const text = (await request.text()).slice(0, MAX_FORM_BYTES);
    form = new URLSearchParams(text);
  }
  let result;
  try {
    result = await handleReview({
    method: request.method,
    token: context.caller.token,
    search: url.searchParams,
    form,
    cookieHeader: request.headers.get("cookie"),
    deps: { entities: serviceEntities(context), signedUrl: (asset, seconds) => signedUrl(context, asset, seconds), sendEmail: emailSender(context), appUrl: readAppUrl() },
    });
  } catch (error) {
    console.error("review page failed", error?.status ?? "", String(error?.message ?? "").slice(0, 200));
    result = outagePage();
  }
  return new Response(result.body || null, { status: result.status, headers: result.headers });
}

export const Route = createFileRoute("/api/public-routes/review/$token")({
  server: {
    middleware: [verifyCaller(verifyToken)],
    handlers: { GET: respond, POST: respond },
  },
});
