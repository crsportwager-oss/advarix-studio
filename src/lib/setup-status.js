// The platform admin's Setup status page: which connections and secrets are in place, and what each one
// switches on. Pure: turns facts gathered on the server (never secret values) into a checklist.

/** The newest ledger migration this version of the app expects. */
export const LEDGER_SCHEMA = "003_erasure.sql";

import { tickHealth } from "@/lib/tick-run";

const item = (id, label, status, detail, fix, unlocks) => ({ id, label, status, detail, fix: status === "ok" || status === "waiting" ? null : fix, unlocks });

/**
 * facts: { ledgerUrl: { set, https }, secretLength, health: { reached, ok, database, schema } | null,
 *   signed: "ok" | "mismatch" | "error" | "skipped", appUrl: { set, valid }, prices: [{ id, label, priced }] | null,
 *   push: "ok" | "invalid" | "missing", alertEmails: number, payments: "ok" | "error", tickRuns: [TickRun] (newest first) }
 */
export function setupChecklist(f, now = Date.now()) {
  const out = [];
  out.push(item("ledger_url", "Credit ledger address", !f.ledgerUrl.set ? "missing" : f.ledgerUrl.https ? "ok" : "problem",
    !f.ledgerUrl.set ? "LEDGER_URL isn't set." : f.ledgerUrl.https ? "LEDGER_URL is set." : "LEDGER_URL must start with https://.",
    "Deploy the ledger (services/ledger has a Dockerfile), then run: base44 secrets set LEDGER_URL", "Credits, billing, budgets, image generation"));
  out.push(item("ledger_secret", "Shared secret", f.secretLength === 0 ? "missing" : f.secretLength >= 32 ? "ok" : "problem",
    f.secretLength === 0 ? "LEDGER_SHARED_SECRET isn't set." : f.secretLength >= 32 ? "LEDGER_SHARED_SECRET is set." : "LEDGER_SHARED_SECRET is shorter than 32 characters.",
    "Make 32+ random characters, set the same value on the ledger host and with: base44 secrets set LEDGER_SHARED_SECRET", "Every call between the app and the ledger"));
  const h = f.health;
  out.push(item("ledger_health", "Ledger answering", !f.ledgerUrl.set || !f.ledgerUrl.https ? "waiting" : !h?.reached ? "problem" : h.database !== "ok" ? "problem" : h.schema !== LEDGER_SCHEMA ? "problem" : "ok",
    !f.ledgerUrl.set || !f.ledgerUrl.https ? "Waits for the ledger address."
      : !h?.reached ? "The ledger didn't answer at /health."
      : h.database !== "ok" ? "The ledger answers but can't reach its database."
      : h.schema !== LEDGER_SCHEMA ? `The ledger's database is on ${h.schema ?? "no migration"}; this app needs ${LEDGER_SCHEMA}.`
      : "The ledger and its database answer, on the expected migration.",
    !h?.reached ? "Check the ledger host is running and LEDGER_URL is its public https address." : h.database !== "ok" ? "Check DATABASE_URL on the ledger host." : "Redeploy the ledger: it runs its migrations on start.",
    "Everything paid"));
  out.push(item("ledger_signed", "App and ledger trust each other", f.signed === "ok" ? "ok" : f.signed === "skipped" ? "waiting" : "problem",
    f.signed === "ok" ? "A signed test call to the ledger worked." : f.signed === "skipped" ? "Waits for the ledger to answer." : f.signed === "mismatch" ? "The ledger refused the app's signature: the two shared secrets differ." : "The signed test call failed.",
    "Set LEDGER_SHARED_SECRET to the same value in Base44 and on the ledger host.", "Everything paid"));
  out.push(item("app_url", "App address", !f.appUrl.set ? "missing" : f.appUrl.valid ? "ok" : "problem",
    !f.appUrl.set ? "APP_URL isn't set." : f.appUrl.valid ? "APP_URL is set." : "APP_URL must be the app's https address.",
    "Run: base44 secrets set APP_URL (the app's https address), and set the same APP_URL on the ledger host so it can wake the app every 15 minutes.",
    "Links in emails, reminders, escalations, summary emails, safety alerts"));
  const tick = tickHealth(f.tickRuns ?? [], now);
  const tickReady = f.appUrl.valid && f.health?.reached && f.signed === "ok";
  out.push(item("background_run", "Background run every 15 minutes", tick.status === "missing" && !tickReady ? "waiting" : tick.status,
    tick.status === "missing" && !tickReady ? "Waits for the ledger and APP_URL: the ledger wakes the app every 15 minutes." : tick.detail,
    tick.status === "missing" || tick.detail.includes("should run")
      ? "Set APP_URL on the ledger host to this app's https address, with the same LEDGER_SHARED_SECRET, and check the ledger's logs for \"app tick failed\"."
      : "Open the app's server logs in Base44 and look for \"step failed\" to see the error; the step is retried on the next run.",
    "Reminders, escalations, summary emails, safety alerts, erasures"));
  const unpriced = (f.prices ?? []).filter((p) => !p.priced);
  out.push(item("prices", "Model prices", f.prices == null ? "waiting" : unpriced.length ? "missing" : "ok",
    f.prices == null ? "Waits for the ledger." : unpriced.length ? `No confirmed price for: ${unpriced.map((p) => p.label).join(", ")}.` : "Every model has a confirmed price.",
    "Confirm what one generation costs, then run npm run set-price in services/ledger (see Blocker 14).", "Image generation"));
  out.push(item("push", "Push notification keys", f.push === "ok" ? "ok" : f.push === "invalid" ? "problem" : "missing",
    f.push === "ok" ? "Push keys are set and valid." : f.push === "invalid" ? "Push keys are set but don't work together, or no contact address is set." : "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY aren't set.",
    "Run npm run vapid-keys on your computer, then base44 secrets set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (and APP_URL).", "Push notifications on phones and browsers"));
  out.push(item("alerts", "Safety alert emails", f.alertEmails > 0 ? "ok" : "missing",
    f.alertEmails > 0 ? `${f.alertEmails} ${f.alertEmails === 1 ? "address gets" : "addresses get"} safety alerts.` : "ADMIN_ALERT_EMAILS isn't set.",
    "Run: base44 secrets set ADMIN_ALERT_EMAILS (addresses of registered users, comma separated).", "Emails when an AI model or workspace is paused automatically"));
  out.push(item("payments", "Payments", f.payments === "ok" ? "ok" : "missing",
    f.payments === "ok" ? "Base44 payments answers." : "Base44 payments isn't connected, or didn't answer.",
    "Connect Stripe or Base44 Payments in the Base44 dashboard, in test mode first (Blockers 16–18).", "Buying credits and plans"));
  return out;
}

export const STATUS_ORDER = { problem: 0, missing: 1, waiting: 2, ok: 3 };
export function setupSummary(items) {
  const done = items.filter((i) => i.status === "ok").length;
  return { done, total: items.length, problems: items.filter((i) => i.status === "problem").length };
}
