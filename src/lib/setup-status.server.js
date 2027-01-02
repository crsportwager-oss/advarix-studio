// Gathers the facts for the Setup status page. Reads whether secrets are set, never their values.
import { LEGAL_PAGES, isPublished } from "@/lib/legal-pages";
import { activeRegistrations } from "@/lib/tax";
import { secrets } from "base44:runtime";
import { alertAddresses } from "@/lib/breakers";
import { LedgerError, ledger } from "@/lib/ledger.server";
import { MODELS } from "@/lib/models";
import { META } from "@/lib/providers/meta-ads";
import { readAppUrl, readVapid } from "@/lib/notify.server";
import { recentTickRuns } from "@/lib/tick-run.server";

const WEEK = 7 * 24 * 3600 * 1000;

/**
 * Meta facts, without secret values: which settings are set, whether Meta accepts the app ID and secret
 * together (an app access token, sent only to Meta), and how workspaces' connections and sends are doing.
 */
export async function metaFacts({ read, fetchImpl = fetch, entities, now = Date.now() }) {
  const appId = String(read("META_APP_ID") ?? "").trim();
  const secret = String(read("META_APP_SECRET") ?? "").trim();
  const out = {
    appIdSet: appId.length > 0, appIdValid: /^\d{5,20}$/.test(appId), secretLength: secret.length,
    tokenKeyLength: String(read("META_TOKEN_KEY") ?? "").trim().length, appCheck: "skipped",
    connected: 0, expired: 0, expiringSoon: 0, failedSends7d: 0,
  };
  if (out.appIdValid && out.secretLength >= 16) {
    try {
      const q = new URLSearchParams({ fields: "id", access_token: `${appId}|${secret}` });
      const res = await fetchImpl(`${META.graph}/${META.version}/${appId}?${q}`, { signal: AbortSignal.timeout(8000) });
      const body = await res.json().catch(() => ({}));
      out.appCheck = res.ok && String(body?.id) === appId ? "ok" : res.status >= 500 ? "error" : "mismatch";
    } catch {
      out.appCheck = "error";
    }
  }
  try {
    const e = typeof entities === "function" ? entities() : entities;
    const conns = await e.AdAccountConnection.filter({ platform: "meta", status: "connected" }, "-created_date", 500);
    out.connected = conns.length;
    out.expired = conns.filter((c) => c.token_expires_at && Date.parse(c.token_expires_at) <= now).length;
    out.expiringSoon = conns.filter((c) => c.token_expires_at && Date.parse(c.token_expires_at) > now && Date.parse(c.token_expires_at) - now <= WEEK).length;
    const failed = await e.AdPublish.filter({ status: "failed", platform: "meta" }, "-created_date", 200);
    out.failedSends7d = failed.filter((p) => now - Date.parse(p.finished_at ?? p.created_date ?? 0) <= WEEK).length;
  } catch {
    // Counts are extra information; the checklist still shows the settings.
  }
  return out;
}

/** Google Ads facts, without secret values: which settings look right, and how connections and sends are doing. */
export async function googleFacts({ read, entities, now = Date.now() }) {
  const len = (k) => String(read(k) ?? "").trim().length;
  const out = {
    developerTokenLength: len("GOOGLE_ADS_DEVELOPER_TOKEN"),
    clientIdSet: len("GOOGLE_ADS_CLIENT_ID") > 0,
    clientIdValid: String(read("GOOGLE_ADS_CLIENT_ID") ?? "").trim().endsWith(".apps.googleusercontent.com"),
    clientSecretLength: len("GOOGLE_ADS_CLIENT_SECRET"),
    tokenKeyLength: len("GOOGLE_ADS_TOKEN_KEY"),
    connected: 0, failedSends7d: 0,
  };
  try {
    const e = typeof entities === "function" ? entities() : entities;
    out.connected = (await e.AdAccountConnection.filter({ platform: "google", status: "connected" }, "-created_date", 500)).length;
    const failed = await e.AdPublish.filter({ status: "failed", platform: "google" }, "-created_date", 200);
    out.failedSends7d = failed.filter((p) => now - Date.parse(p.finished_at ?? p.created_date ?? 0) <= WEEK).length;
  } catch {
    // Counts are extra information; the checklist still shows the settings.
  }
  return out;
}

/** TikTok facts, without secret values: which settings look right, and how connections and uploads are doing. */
export async function tiktokFacts({ read, entities, now = Date.now() }) {
  const val = (k) => String(read(k) ?? "").trim();
  const out = {
    appIdSet: val("TIKTOK_APP_ID").length > 0, appIdValid: /^\d{5,30}$/.test(val("TIKTOK_APP_ID")),
    appSecretLength: val("TIKTOK_APP_SECRET").length, tokenKeyLength: val("TIKTOK_TOKEN_KEY").length,
    connected: 0, failedUploads7d: 0,
  };
  if (!out.appIdSet && !out.appSecretLength && !out.tokenKeyLength) return out;
  try {
    const e = typeof entities === "function" ? entities() : entities;
    out.connected = (await e.AdAccountConnection.filter({ platform: "tiktok", status: "connected" }, "-created_date", 500)).length;
    const failed = await e.AdPublish.filter({ status: "failed", platform: "tiktok" }, "-created_date", 200);
    out.failedUploads7d = failed.filter((p) => now - Date.parse(p.finished_at ?? p.created_date ?? 0) <= WEEK).length;
  } catch {
    // Counts are extra information; the checklist still shows the settings.
  }
  return out;
}

const isHttps = (v) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

/** Whether Stripe renewal events are set up and arriving; counts only. */
export async function stripeFacts({ read, entities }) {
  const secret = String(read("STRIPE_WEBHOOK_SECRET") ?? "").trim();
  const facts = { secret: !secret ? "missing" : secret.startsWith("whsec_") && secret.length >= 20 ? "ok" : "invalid", lastEventAt: null, lastMatchedAt: null, unmatched: 0, livemode: false };
  if (facts.secret !== "ok") return facts;
  try {
    const [row] = await entities().PlatformSetting.filter({ key: "stripe_webhook" }, "-updated_date", 1);
    const v = row?.value ?? {};
    Object.assign(facts, { lastEventAt: v.last_event_at ?? null, lastMatchedAt: v.last_matched_at ?? null, unmatched: v.unmatched ?? 0, livemode: v.livemode === true });
  } catch {
    // counts stay empty
  }
  return facts;
}

export async function setupFacts({ context, read = (k) => secrets.get(k), fetchImpl = fetch, ledgerApi = ledger, vapid = readVapid, appUrl = readAppUrl, tickRuns = () => recentTickRuns(context.getBase44().asServiceRole.entities), metaEntities = null, legalPages = LEGAL_PAGES }) {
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
      // Only models that are offered: video and voice count once their keys are set. Optional models not
      // launched yet (script writing) don't hold setup back; their own tab says they need a price.
      const keyFor = { video: "RUNWAY_API_KEY", voice: "ELEVENLABS_API_KEY" };
      const offered = MODELS.filter((m) => m.launched !== false && (!keyFor[m.kind] || String(read(keyFor[m.kind]) ?? "").trim().length >= 20));
      const prices = await ledgerApi.prices(offered.map((m) => m.id));
      facts.signed = "ok";
      facts.prices = offered.map((m) => ({ id: m.id, label: m.label, priced: prices.some((p) => p.provider_model_id === m.id) }));
    } catch (error) {
      facts.signed = error instanceof LedgerError && error.code === "UNAUTHENTICATED" ? "mismatch" : "error";
    }
  }
  // Published from the legal review dashboard (LegalPublication); the privacy policy also counts while its
  // bundled text is live. counselApproved lists the documents published from a version counsel approved.
  let pubs = [];
  try { pubs = await context.getBase44().asServiceRole.entities.LegalPublication.list("-published_at", 50); } catch { /* none yet */ }
  const pub = (k) => pubs.find((p) => p.document_key === k);
  facts.legal = {
    policy: Boolean(pub("privacy")) || isPublished(legalPages.privacy?.raw),
    terms: Boolean(pub("terms")) || isPublished(legalPages.terms?.raw),
    refunds: Boolean(pub("refunds")),
    counselApproved: pubs.filter((p) => p.counsel_approved).map((p) => p.document_key),
  };
  try {
    const regs = await context.getBase44().asServiceRole.entities.TaxRegistration.list("-created_date", 200);
    facts.tax = { activeRegistrations: activeRegistrations(regs).length };
  } catch { facts.tax = { activeRegistrations: 0 }; }
  facts.runwayKeyLength = String(read("RUNWAY_API_KEY") ?? "").trim().length;
  facts.moderationKeyLength = String(read("OPENAI_MODERATION_KEY") ?? "").trim().length;
  facts.csamModeration = String(read("OPENAI_CSAM_MODERATION") ?? "").trim().toLowerCase() === "on";
  facts.elevenLabsKeyLength = String(read("ELEVENLABS_API_KEY") ?? "").trim().length;
  facts.tiktok = await tiktokFacts({ read, entities: metaEntities ?? (() => context.getBase44().asServiceRole.entities) });
  facts.google = await googleFacts({ read, entities: metaEntities ?? (() => context.getBase44().asServiceRole.entities) });
  facts.meta = await metaFacts({ read, fetchImpl, entities: metaEntities ?? (() => context.getBase44().asServiceRole.entities) });
  facts.stripe = await stripeFacts({ read, entities: metaEntities ?? (() => context.getBase44().asServiceRole.entities) });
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
