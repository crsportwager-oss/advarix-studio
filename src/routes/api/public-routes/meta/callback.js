// Meta's sign-in callback (OAuth). Public, because Meta's redirect carries no Base44 login. verifyCaller
// checks the signed state this app issued (forged or expired states get 401); the handler then accepts
// the sign-in only once, only for the workspace that started it, and only if the person is still an
// owner or admin there. The token is stored encrypted. Nothing from the request is logged.
import { createFileRoute } from "@tanstack/react-router";
import { verifyCaller } from "@/lib/auth-middleware";
import { completeConnect } from "@/lib/meta-publishing";
import { metaSettings } from "@/lib/providers/meta-ads.server";
import { verifyState } from "@/lib/providers/meta-ads";
import { logActivity } from "@/lib/activity.server";
import { CAN, normalizeEmail, serviceEntities } from "@/lib/workspace.server";

const verify = async ({ request }) => {
  const settings = metaSettings();
  if (!settings) return null;
  const state = new URL(request.url).searchParams.get("state") ?? "";
  return (await verifyState(state, settings.appSecret)) ? { settings } : null;
};

const back = (appUrl, tenantId, params) =>
  new Response(null, { status: 302, headers: { Location: tenantId ? `${appUrl}/w/${encodeURIComponent(tenantId)}/settings?${new URLSearchParams(params)}` : `${appUrl}/workspaces`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

async function respond({ request, context }) {
  const { settings } = context.caller;
  const url = new URL(request.url);
  const entities = serviceEntities(context);
  const isManager = async (tenantId, email) => {
    const rows = await entities.Membership.filter({ tenant_id: tenantId, user_email: normalizeEmail(email), status: "active" }, "-created_date", 5);
    return rows.some((m) => m.tenant_id === tenantId && CAN.manageWorkspace.includes(m.role));
  };
  let result;
  try {
    if (url.searchParams.get("error")) {
      result = { ok: false, reason: "The Meta sign-in was cancelled." };
      const s = await verifyState(url.searchParams.get("state"), settings.appSecret);
      result.tenantId = s?.tenantId;
    } else {
      result = await completeConnect({ entities, state: url.searchParams.get("state"), code: url.searchParams.get("code") ?? "", settings, isManager });
    }
  } catch (error) {
    console.error("meta callback failed", String(error?.message ?? "").slice(0, 120));
    result = { ok: false, reason: "Connecting to Meta failed. Try again." };
  }
  if (result.ok) {
    await logActivity({ context, entities, tenantId: result.tenantId, action: "adaccount.connect", target: { type: "ad_account", id: "", name: "Meta" }, actor: { type: "member", email: result.email, name: null } });
    return back(settings.appUrl, result.tenantId, { meta: "connected" });
  }
  return back(settings.appUrl, result.tenantId, { meta: "error", reason: result.reason.slice(0, 200) });
}

export const Route = createFileRoute("/api/public-routes/meta/callback")({
  server: { middleware: [verifyCaller(verify)], handlers: { GET: respond } },
});
