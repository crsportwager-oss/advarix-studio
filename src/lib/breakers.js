// Section 36: words for circuit breakers on the admin page and in alert emails. Pure.
import { oneLine } from "@/lib/notify";

export const SCOPE_LABEL = { platform: "Everything", provider_model: "AI model", tenant: "Workspace", workflow: "Workflow" };
export const STATE_LABEL = { open: "Paused", half_open: "Testing again", closed: "Running" };

/** "the AI model img-1", "the workspace Golden Touch", "everything". */
export function scopePhrase(scope, scopeId, names = {}) {
  if (scope === "platform") return "everything";
  if (scope === "tenant") return `the workspace ${names[scopeId] ?? scopeId}`;
  if (scope === "provider_model") return `the AI model ${scopeId}`;
  return `the workflow ${scopeId}`;
}

/** Alert addresses from the ADMIN_ALERT_EMAILS secret: comma or space separated, at most 10. */
export function alertAddresses(value) {
  return [...new Set(String(value ?? "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)))].slice(0, 10);
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One email for a batch of automatic pauses. */
export function breakerAlertEmail(alerts, { names = {}, appUrl = null } = {}) {
  const one = alerts.length === 1;
  const subject = oneLine(one
    ? `Advarix Studio paused ${scopePhrase(alerts[0].scope, alerts[0].scopeId, names)}`
    : `Advarix Studio paused ${alerts.length} things automatically`, 150);
  const lines = alerts.map((a) => ({ what: scopePhrase(a.scope, a.scopeId, names), why: a.reason, when: new Date(a.createdAt).toUTCString() }));
  const link = appUrl ? `${appUrl}/admin/safety` : null;
  const intro = "A circuit breaker opened automatically. New paid jobs there are refused (nobody is charged); jobs already running finish.";
  const after = "AI models are tried again after a cool-down and close by themselves once jobs succeed. A paused workspace stays paused until an administrator checks it and turns it back on.";
  const text = [intro, "", ...lines.map((l) => `• Paused ${l.what}\n  ${l.why}\n  ${l.when}`), "", after, ...(link ? ["", `Open Safety: ${link}`] : [])].join("\n");
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f5f9;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b1e2b">
<div style="max-width:560px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:12px;padding:24px">
<p style="margin:0 0 12px;font-weight:600;color:#4f46e5">Advarix Studio</p><p>${esc(intro)}</p>
${lines.map((l) => `<div style="border-left:3px solid #dc3c3d;padding:8px 12px;margin:12px 0;background:#fdf3f3"><strong>Paused ${esc(l.what)}</strong><br>${esc(l.why)}<br><span style="color:#6b7080;font-size:13px">${esc(l.when)}</span></div>`).join("")}
<p style="color:#4a4f60">${esc(after)}</p>
${link ? `<p><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open Safety</a></p>` : ""}
</div><p style="color:#8b90a5;font-size:12px;text-align:center">Sent to the addresses in ADMIN_ALERT_EMAILS.</p></div></body></html>`;
  return { subject, text, html };
}
