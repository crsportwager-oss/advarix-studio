// The page behind "Stop these emails" links. It works without signing in, like the reviewer page:
// the random token in the link names one membership and can only turn that member's emails off.
// Opening the link changes nothing (mail scanners open links); the person confirms with a button.
import { EMAIL_KINDS, emailPrefs } from "@/lib/notify";

/** Emails that aren't on/off kinds but can still be stopped from their own link. */
const OTHER = { escalation_digest: { label: "Escalation summary emails", off: { escalation_digest: "off" } } };
const labelOf = (kind) => OTHER[kind]?.label.toLowerCase() ?? `emails about ${EMAIL_KINDS[kind].label.toLowerCase()}`;
import { UNSUBSCRIBE_BASE } from "@/lib/notify.server";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const CSS = `*{box-sizing:border-box}body{margin:0;background:#070a14;color:#e7e9f2;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:460px;margin:80px auto;padding:0 20px}.card{background:#0e1220;border:1px solid #232a3d;border-radius:16px;padding:24px}
h1{font-size:22px;margin:0 0 8px}.muted{color:#8b90a5}button{font:inherit;border-radius:8px;padding:10px 16px;cursor:pointer;border:1px solid #2c344b;background:#151a2b;color:#e7e9f2;margin:12px 8px 0 0}
button.primary{background:#22d3ee;color:#04121a;border-color:#22d3ee;font-weight:600}`;
const page = (status, heading, inner) => ({
  status,
  headers: HEADERS,
  body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(heading)}</title><style>${CSS}</style></head><body><main><section class="card"><h1>${esc(heading)}</h1>${inner}</section></main></body></html>`,
});
const invalid = () => page(404, "This link doesn't work any more", `<p class="muted">You can still change which emails you get in Advarix Studio, under My work → Notification settings.</p>`);
export const unsubscribeOutage = () => page(503, "Email settings can't be changed right now", `<p class="muted">Please try again in a few minutes.</p>`);

/** GET shows what will change; POST (with kind = one kind, or "all") turns it off. */
export async function handleUnsubscribe({ method, token, search, form, deps }) {
  const { entities } = deps;
  const found = (await entities.Membership.filter({ email_unsubscribe_token: token }, "-created_date", 2))
    .filter((m) => m.email_unsubscribe_token === token && m.status === "active");
  if (found.length !== 1) return invalid();
  const membership = found[0];
  const workspace = await entities.Workspace.get(membership.tenant_id).catch(() => null);
  const wsName = workspace?.name ?? "this workspace";
  const action = `${UNSUBSCRIBE_BASE}/${encodeURIComponent(token)}`;

  if (method === "POST") {
    const kind = form?.get("kind");
    if (kind !== "all" && !EMAIL_KINDS[kind] && !OTHER[kind]) return invalid();
    if (OTHER[kind]) {
      await entities.Membership.update(membership.id, OTHER[kind].off);
    } else {
      const prefs = emailPrefs(membership, workspace?.notification_policy);
      const next = kind === "all" ? Object.fromEntries(Object.keys(prefs).map((k) => [k, false])) : { ...prefs, [kind]: false };
      // "All" also stops the escalation summary.
      await entities.Membership.update(membership.id, { email_prefs: next, ...(kind === "all" ? OTHER.escalation_digest.off : {}) });
    }
    const what = kind === "all" ? "notification emails" : labelOf(kind);
    return page(200, "You're unsubscribed", `<p>You won't get ${esc(what)} from ${esc(wsName)} any more.</p><p class="muted">Changed your mind? Turn them back on in Advarix Studio, under My work → Notification settings.</p>`);
  }

  const asked = search?.get("kind");
  const kind = EMAIL_KINDS[asked] || OTHER[asked] ? asked : null;
  const one = kind
    ? `<form method="post" action="${esc(action)}"><input type="hidden" name="kind" value="${esc(kind)}"><button class="primary" type="submit">Stop ${esc(labelOf(kind))}</button></form>`
    : "";
  return page(200, "Stop emails from Advarix Studio?", `<p class="muted">For your membership of <strong>${esc(wsName)}</strong>.</p>${one}<form method="post" action="${esc(action)}"><input type="hidden" name="kind" value="all"><button class="${kind ? "" : "primary"}" type="submit">Stop all notification emails from this workspace</button></form>`);
}
