// The platform admin's Setup status page: which connections and secrets are in place, and what each one
// switches on. Pure: turns facts gathered on the server (never secret values) into a checklist.

/** The newest ledger migration this version of the app expects. */
export const LEDGER_SCHEMA = "005_job_costs_and_failures.sql";

import { tickHealth } from "@/lib/tick-run";

const item = (id, label, status, detail, fix, unlocks, optional = false) => ({ id, label, status, detail, fix: status === "ok" || status === "waiting" ? null : fix, unlocks, optional });

/** Stripe renewal events: only needed when Base44 payments uses Stripe (Blockers #18). */
export function stripeItem(s) {
  const fix = "Follow docs/STRIPE_RENEWALS_SETUP.md: add the endpoint <APP_URL>/api/public-routes/stripe/webhook in Stripe, then add STRIPE_WEBHOOK_SECRET in Base44's Secrets";
  const unlocks = "Plan credits for each month after the first, with Stripe";
  if (s.secret === "missing") return item("stripe_renewals", "Stripe renewals", "off", "Off. Only needed if Base44 payments uses Stripe: without it, plan months after the first aren't credited.", fix, unlocks, true);
  if (s.secret === "invalid") return item("stripe_renewals", "Stripe renewals", "problem", "STRIPE_WEBHOOK_SECRET should be the endpoint's signing secret, starting with whsec_.", fix, unlocks, true);
  if (!s.lastEventAt) return item("stripe_renewals", "Stripe renewals", "waiting", "The secret is set; no event has arrived from Stripe yet. One arrives with the next plan payment or cancellation.", fix, unlocks, true);
  if (s.unmatched > 0 && !s.lastMatchedAt) return item("stripe_renewals", "Stripe renewals", "problem",
    `${s.unmatched} Stripe ${s.unmatched === 1 ? "event has" : "events have"} arrived, but none matched a Studio plan. Base44 may not pass Studio's subscription details to Stripe.`,
    "Check one event in Stripe's webhook log: it should name a subscription whose metadata has subscription_record_id. If not, ask Base44 support, or switch to Base44 Payments.", unlocks, true);
  return item("stripe_renewals", "Stripe renewals", "ok", `Stripe events arrive and match Studio plans${s.livemode ? "" : " (test mode so far)"}.`, fix, unlocks, true);
}

/** A provider key: "off" while unset (optional), "problem" when it's too short to be real, else "ok". */
const keyItem = (id, label, length, name, fix, unlocks) => item(id, label, length === 0 ? "off" : length >= 20 ? "ok" : "problem",
  length === 0 ? `${name} isn't set. Optional: this format stays off until it is.` : length >= 20 ? `${name} is set, so this format is offered once its price is set.` : `${name} is shorter than a real key.`,
  fix, unlocks, true);

/**
 * facts: { ledgerUrl: { set, https }, secretLength, health: { reached, ok, database, schema } | null,
 *   signed: "ok" | "mismatch" | "error" | "skipped", appUrl: { set, valid }, prices: [{ id, label, priced }] | null,
 *   push: "ok" | "invalid" | "missing", alertEmails: number, payments: "ok" | "error", tickRuns: [TickRun] (newest first),
 *   runwayKeyLength: number, elevenLabsKeyLength: number,
 *   meta: { appIdSet, appIdValid, secretLength, tokenKeyLength, appCheck: "ok" | "mismatch" | "error" | "skipped",
 *     connected, expired, expiringSoon, failedSends7d },
 *   legal: { policy, terms } (whether each text in src/content/legal/ is published),
 *   tiktok: { appIdSet, appIdValid, appSecretLength, tokenKeyLength, connected, failedUploads7d },
 *   google: { developerTokenLength, clientIdSet, clientIdValid, clientSecretLength, tokenKeyLength, connected, failedSends7d },
 *   stripe: { secret: "missing" | "invalid" | "ok", lastEventAt, lastMatchedAt, unmatched, livemode } }
 */
export function setupChecklist(f, now = Date.now()) {
  const out = [];
  out.push(item("ledger_url", "Credit ledger address", !f.ledgerUrl.set ? "missing" : f.ledgerUrl.https ? "ok" : "problem",
    !f.ledgerUrl.set ? "LEDGER_URL isn't set." : f.ledgerUrl.https ? "LEDGER_URL is set." : "LEDGER_URL must start with https://.",
    "Deploy the ledger (services/ledger has a Dockerfile), then add LEDGER_URL (its https address) in Base44's Secrets", "Credits, billing, budgets, image generation"));
  out.push(item("ledger_secret", "Shared secret", f.secretLength === 0 ? "missing" : f.secretLength >= 32 ? "ok" : "problem",
    f.secretLength === 0 ? "LEDGER_SHARED_SECRET isn't set." : f.secretLength >= 32 ? "LEDGER_SHARED_SECRET is set." : "LEDGER_SHARED_SECRET is shorter than 32 characters.",
    "Make 32+ random characters, set the same value on the ledger host and as LEDGER_SHARED_SECRET in Base44's Secrets", "Every call between the app and the ledger"));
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
    "Add APP_URL (the app's https address) in Base44's Secrets, and set the same APP_URL on the ledger host so it can wake the app every 15 minutes.",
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
    "Confirm what one generation costs (per image, per video second, per 100 characters of voice), then run npm run set-price in services/ledger (see Blocker 14 and docs/PROVIDERS.md).", "Image, video and voice generation"));
  out.push(item("push", "Push notification keys", f.push === "ok" ? "ok" : f.push === "invalid" ? "problem" : "missing",
    f.push === "ok" ? "Push keys are set and valid." : f.push === "invalid" ? "Push keys are set but don't work together, or no contact address is set." : "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY aren't set.",
    "Run npm run vapid-keys on your computer, then add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (and APP_URL) in Base44's Secrets.", "Push notifications on phones and browsers"));
  out.push(item("alerts", "Safety alert emails", f.alertEmails > 0 ? "ok" : "missing",
    f.alertEmails > 0 ? `${f.alertEmails} ${f.alertEmails === 1 ? "address gets" : "addresses get"} safety alerts.` : "ADMIN_ALERT_EMAILS isn't set.",
    "Add ADMIN_ALERT_EMAILS (addresses of registered users, comma separated) in Base44's Secrets.", "Emails when an AI model or workspace is paused automatically"));
  const mk = f.moderationKeyLength ?? 0;
  out.push(item("moderation", "Image safety check", mk === 0 ? "missing" : mk >= 20 ? "ok" : "problem",
    mk === 0 ? "OPENAI_MODERATION_KEY isn't set, so uploaded and generated images aren't checked."
      : mk < 20 ? "OPENAI_MODERATION_KEY is shorter than a real key."
      : f.csamModeration ? "Images and requests are checked, including OpenAI's CSAM image check." : "Images and requests are checked. OpenAI's CSAM image check is off until OpenAI approves it (then set OPENAI_CSAM_MODERATION to on).",
    "Make an API key in your OpenAI account, then add OPENAI_MODERATION_KEY in Base44's Secrets (see docs/PROVIDERS.md). Needed before launch.",
    "Checking every uploaded and generated image, and each request, for sexual content (Section 30)"));
  out.push(item("payments", "Payments", f.payments === "ok" ? "ok" : "missing",
    f.payments === "ok" ? "Base44 payments answers." : "Base44 payments isn't connected, or didn't answer.",
    "Connect Stripe or Base44 Payments in the Base44 dashboard, in test mode first (Blockers 16–18).", "Buying credits and plans"));
  out.push(stripeItem(f.stripe ?? { secret: "missing" }));
  const legal = f.legal ?? { policy: false, terms: false, refunds: false, counselApproved: [] };
  const unpublished = [!legal.policy && "privacy policy", !legal.terms && "terms of service"].filter(Boolean);
  out.push(item("legal_pages", "Privacy policy and terms", unpublished.length ? "missing" : "ok",
    unpublished.length ? `The ${unpublished.join(" and ")} ${unpublished.length === 1 ? "isn't" : "aren't"} published yet.` : "Both are published, with the data deletion page, under <APP_URL>/api/public-routes/legal/.",
    "Publish them from Admin > Legal review once counsel has approved them. Meta, Google and TikTok ask for these addresses: <APP_URL>/privacy and <APP_URL>/terms-of-service (or, while the app is Private, <APP_URL>/api/public-routes/legal/privacy and /terms).",
    "Meta's App Review, Google's sign-in verification and TikTok's app review"));
  // Going live (legal framework, Phase 7): no live payments before counsel-approved Terms and Refund Policy are published.
  const approved = ["terms", "refunds"].every((k) => (legal.counselApproved ?? []).includes(k));
  const live = Boolean(f.stripe?.livemode);
  out.push(item("go_live_legal", "Terms and refund policy before live payments", approved ? "ok" : live ? "problem" : "waiting",
    approved ? "The Terms of Service and the Refund and Cancellation Policy are published after counsel review, and buyers agree to them at checkout."
      : live ? "Stripe is taking live payments, but the Terms of Service and the Refund and Cancellation Policy aren't published after counsel review yet."
      : "Don't switch Stripe to live mode yet: the Terms of Service and the Refund and Cancellation Policy must first be approved by counsel and published.",
    "Send both to counsel from Admin > Legal review, record the approval, and publish them. Then switch Stripe to live mode.",
    "Taking real payments under published terms", true));
  // Tax (legal framework, Phase 2): records now, collection later. A registration with no way to collect is a problem.
  const tax = f.tax ?? { activeRegistrations: 0 };
  out.push(item("tax", "Tax", tax.activeRegistrations ? "problem" : "ok",
    tax.activeRegistrations
      ? `${tax.activeRegistrations} tax registration${tax.activeRegistrations === 1 ? " is" : "s are"} in force, but Base44's checkout can't add tax, so none is being collected.`
      : "Every sale and refund is recorded in Admin > Tax. No tax is collected, and no registration is recorded.",
    "Ask your accountant, then move checkout to Stripe Tax (or another checkout that can add tax) before collecting; until then customers are told no tax is added.",
    "Tax records for your accountant, and collecting tax where you're registered"));

  // Optional formats and integrations: "Not set up" is fine; only a broken setup needs fixing.
  out.push(keyItem("video_key", "Video (Runway)", f.runwayKeyLength ?? 0, "RUNWAY_API_KEY",
    "Make a key in your Runway developer account, then add RUNWAY_API_KEY in Base44's Secrets (see docs/PROVIDERS.md).", "Video in each project's Create tab"));
  out.push(keyItem("voice_key", "Voice (ElevenLabs)", f.elevenLabsKeyLength ?? 0, "ELEVENLABS_API_KEY",
    "Make a key on an ElevenLabs plan that allows commercial use, then add ELEVENLABS_API_KEY in Base44's Secrets (see docs/PROVIDERS.md).", "Voice-overs in each project's Create tab"));
  const m = f.meta ?? {};
  const anyMeta = m.appIdSet || m.secretLength > 0 || m.tokenKeyLength > 0;
  const metaProblems = [
    !m.appIdSet ? "META_APP_ID isn't set" : !m.appIdValid ? "META_APP_ID isn't a Meta app ID (digits only)" : null,
    !m.secretLength ? "META_APP_SECRET isn't set" : m.secretLength < 16 ? "META_APP_SECRET is too short" : null,
    !m.tokenKeyLength ? "META_TOKEN_KEY isn't set" : m.tokenKeyLength < 32 ? "META_TOKEN_KEY is shorter than 32 characters" : null,
    !f.appUrl.valid ? "APP_URL isn't a valid https address (Meta sends people back to it)" : null,
  ].filter(Boolean);
  const metaStatus = !anyMeta ? "off" : metaProblems.length || m.appCheck === "mismatch" || m.appCheck === "error" ? "problem" : "ok";
  out.push(item("meta_app", "Meta app (sending ads)", metaStatus,
    !anyMeta ? "The Meta app's secrets aren't set. Optional: until they are, ads are downloaded as ad sheets instead."
      : metaProblems.length ? `${metaProblems.join("; ")}.`
      : m.appCheck === "mismatch" ? "Meta didn't accept META_APP_ID with META_APP_SECRET: they're from different apps, or the secret was reset."
      : m.appCheck === "error" ? "Meta didn't answer the check. Try again in a moment."
      : "Meta accepted the app ID and secret. Workspaces can connect in Settings.",
    metaProblems.length || !anyMeta
      ? "Create a Business app at developers.facebook.com with Facebook Login for Business and the Marketing API, add <APP_URL>/api/public-routes/meta/callback as a redirect address, then add META_APP_ID, META_APP_SECRET and META_TOKEN_KEY in Base44's Secrets (see docs/PROVIDERS.md)."
      : "Copy the App ID and App Secret again from the app's Basic settings at developers.facebook.com, and update both in Base44's Secrets.",
    "Sending ads to Meta, paused, from each project's Ads tab", true));
  if (metaStatus === "ok") {
    const bits = [`${m.connected ?? 0} workspace${m.connected === 1 ? "" : "s"} connected`];
    if (m.expired) bits.push(`${m.expired} expired`);
    if (m.expiringSoon) bits.push(`${m.expiringSoon} expiring within a week`);
    bits.push(`${m.failedSends7d ?? 0} failed send${m.failedSends7d === 1 ? "" : "s"} in the last 7 days`);
    out.push(item("meta_sends", "Meta connections and sends", m.failedSends7d ? "problem" : "ok", `${bits.join(", ")}.`,
      "Open the app's server logs in Base44 and look for \"meta publish failed\" or \"meta video check failed\". If App Review isn't finished, only people with a role on the Meta app can connect.",
      "Sending ads to Meta", true));
  }
  const g = f.google ?? {};
  const anyGoogle = g.developerTokenLength > 0 || g.clientIdSet || g.clientSecretLength > 0 || g.tokenKeyLength > 0;
  const googleProblems = [
    !g.developerTokenLength ? "GOOGLE_ADS_DEVELOPER_TOKEN isn't set" : g.developerTokenLength < 10 ? "GOOGLE_ADS_DEVELOPER_TOKEN is too short" : null,
    !g.clientIdSet ? "GOOGLE_ADS_CLIENT_ID isn't set" : !g.clientIdValid ? "GOOGLE_ADS_CLIENT_ID isn't an OAuth client ID (it ends in .apps.googleusercontent.com)" : null,
    !g.clientSecretLength ? "GOOGLE_ADS_CLIENT_SECRET isn't set" : g.clientSecretLength < 16 ? "GOOGLE_ADS_CLIENT_SECRET is too short" : null,
    !g.tokenKeyLength ? "GOOGLE_ADS_TOKEN_KEY isn't set" : g.tokenKeyLength < 32 ? "GOOGLE_ADS_TOKEN_KEY is shorter than 32 characters" : null,
    !f.appUrl.valid ? "APP_URL isn't a valid https address (Google sends people back to it)" : null,
  ].filter(Boolean);
  const googleStatus = !anyGoogle ? "off" : googleProblems.length || g.failedSends7d ? "problem" : "ok";
  out.push(item("google_ads", "Google Ads (sending ads)", googleStatus,
    !anyGoogle ? "The Google Ads settings aren't set. Optional: until they are, Google ads are downloaded as ad sheets instead."
      : googleProblems.length ? `${googleProblems.join("; ")}.`
      : `Settings are in place. ${g.connected ?? 0} workspace${g.connected === 1 ? "" : "s"} connected, ${g.failedSends7d ?? 0} failed send${g.failedSends7d === 1 ? "" : "s"} in the last 7 days. Google can only confirm the settings when someone connects.`,
    googleProblems.length || !anyGoogle
      ? "Apply for a developer token in a Google Ads manager account's API Center, create a Web OAuth client in Google Cloud with <APP_URL>/api/public-routes/google-ads/callback as a redirect address, then add GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET and GOOGLE_ADS_TOKEN_KEY in Base44's Secrets (step by step in docs/GOOGLE_ADS_SETUP.md)."
      : "Open the app's server logs in Base44 and look for \"google publish failed\". Until the developer token has Basic Access, only Google Ads test accounts work.",
    "Sending ads to Google Ads, paused, from each project's Ads tab", true));
  const t = f.tiktok ?? {};
  const anyTikTok = t.appIdSet || t.appSecretLength > 0 || t.tokenKeyLength > 0;
  const tiktokProblems = [
    !t.appIdSet ? "TIKTOK_APP_ID isn't set" : !t.appIdValid ? "TIKTOK_APP_ID isn't a TikTok app ID (digits only)" : null,
    !t.appSecretLength ? "TIKTOK_APP_SECRET isn't set" : t.appSecretLength < 16 ? "TIKTOK_APP_SECRET is too short" : null,
    !t.tokenKeyLength ? "TIKTOK_TOKEN_KEY isn't set" : t.tokenKeyLength < 32 ? "TIKTOK_TOKEN_KEY is shorter than 32 characters" : null,
    !f.appUrl.valid ? "APP_URL isn't a valid https address (TikTok sends people back to it)" : null,
  ].filter(Boolean);
  const tiktokStatus = !anyTikTok ? "off" : tiktokProblems.length || t.failedUploads7d ? "problem" : "ok";
  out.push(item("tiktok", "TikTok (uploading ad videos)", tiktokStatus,
    !anyTikTok ? "The TikTok settings aren't set. Optional: until they are, TikTok ads are downloaded as ad sheets instead."
      : tiktokProblems.length ? `${tiktokProblems.join("; ")}.`
      : `Settings are in place. ${t.connected ?? 0} workspace${t.connected === 1 ? "" : "s"} connected, ${t.failedUploads7d ?? 0} failed upload${t.failedUploads7d === 1 ? "" : "s"} in the last 7 days. TikTok can only confirm the settings when someone connects.`,
    tiktokProblems.length || !anyTikTok
      ? "Create an app in the TikTok API for Business developer portal with <APP_URL>/api/public-routes/tiktok/callback as its redirect address, then add TIKTOK_APP_ID, TIKTOK_APP_SECRET and TIKTOK_TOKEN_KEY in Base44's Secrets (step by step in docs/TIKTOK_SETUP.md)."
      : "Open the app's server logs in Base44 and look for \"tiktok upload failed\" or \"tiktok connect failed\".",
    "Uploading ad videos and the name shown on them to TikTok from each project's Ads tab", true));
  return out;
}

export const STATUS_ORDER = { problem: 0, missing: 1, waiting: 2, off: 3, ok: 4 };
/** Optional items that are off don't count towards the total: they're choices, not gaps. */
export function setupSummary(items) {
  const counted = items.filter((i) => i.status !== "off");
  const done = counted.filter((i) => i.status === "ok").length;
  return { done, total: counted.length, problems: items.filter((i) => i.status === "problem").length, off: items.length - counted.length };
}
