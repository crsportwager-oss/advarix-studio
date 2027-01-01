// Gathers the facts for the Setup status page. Reads whether secrets are set, never their values.
import { secrets } from "base44:runtime";
import { alertAddresses } from "@/lib/breakers";
import { LedgerError, ledger } from "@/lib/ledger.server";
import { MODELS } from "@/lib/models";
import { readAppUrl, readVapid } from "@/lib/notify.server";
import { recentTickRuns } from "@/lib/tick-run.server";

const isHttps = (v) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

export async function setupFacts({ context, read = (k) => secrets.get(k), fetchImpl = fetch, ledgerApi = ledger, vapid = readVapid, appUrl = readAppUrl, tickRuns = () => recentTickRuns(context.getBase44().asServiceRole.entities) }) {
  const url = read("LEDGER_URL") ?? "";
  const secret = read("LEDGER_SHARED_SECRET") ?? "";
  const facts = {
    ledgerUrl: { set: Boolean(url), https: isHttps(url) },
    secretLength: secret.length,
    health: null,
    signed: "skipped",
    appUrl: { set: Boolean(read("APP_URL")), valid: Boolean(appUrl()) },
    prices: null,
    push: "missing",
    alertEmails: alertAddresses(read("ADMIN_ALERT_EMAILS")).length,
    payments: "error",
    tickRuns: [],
  };
  if (facts.ledgerUrl.https) {
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(5000) });
      const body = await res.json().catch(() => null);
      facts.health = { reached: true, ok: Boolean(body?.data?.ok), database: body?.data?.database ?? "unreachable", schema: body?.data?.schema ?? null };
    } catch {
      facts.health = { reached: false };
    }
  }
  if (facts.health?.reached && secret) {
    try {
      // Only models that are offered: video and voice count once their keys are set.
      const keyFor = { video: "RUNWAY_API_KEY", voice: "ELEVENLABS_API_KEY" };
      const offered = MODELS.filter((m) => !keyFor[m.kind] || String(read(keyFor[m.kind]) ?? "").trim().length >= 20);
      const prices = await ledgerApi.prices(offered.map((m) => m.id));
      facts.signed = "ok";
      facts.prices = offered.map((m) => ({ id: m.id, label: m.label, priced: prices.some((p) => p.provider_model_id === m.id) }));
    } catch (error) {
      facts.signed = error instanceof LedgerError && error.code === "UNAUTHENTICATED" ? "mismatch" : "error";
    }
  }
  if (read("VAPID_PUBLIC_KEY") || read("VAPID_PRIVATE_KEY")) facts.push = (await vapid().catch(() => null)) ? "ok" : "invalid";
  facts.tickRuns = await Promise.resolve().then(tickRuns).then((runs) => runs.map((r) => ({ started_at: r.started_at, ok: r.ok, failed_steps: r.failed_steps ?? [] }))).catch(() => []);
  try {
    await context.getBase44().asServiceRole.payments.listPurchases({ limit: 1 });
    facts.payments = "ok";
  } catch {
    facts.payments = "error";
  }
  return facts;
}
