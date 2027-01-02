// Runs the real app in a browser with every server function answered from sample data,
// so screens can be checked without a Base44 app, a ledger or any network.
import { test as base, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const ANSWERS = JSON.parse(readFileSync(new URL("./fixtures/server-answers.json", import.meta.url), "utf8"));
export const T = "ws_demo";
export const P = "proj_1";
export const ME = { id: "u1", email: "owner@example.com", full_name: "Demo Owner", role: "admin" };

// Server function ids are base64url JSON naming the export, e.g. getInbox_createServerFn_handler.
export const fnName = (url) => {
  try {
    const id = new URL(url).pathname.split("/_serverFn/")[1];
    return JSON.parse(Buffer.from(decodeURIComponent(id), "base64url").toString()).export.split("_createServerFn")[0];
  } catch {
    return null;
  }
};

export const test = base.extend({
  signedIn: [true, { option: true }],
  missing: async ({}, provide) => { await provide(new Set()); }, // eslint-disable-line no-empty-pattern
  page: async ({ page, signedIn, missing }, provide) => {
    // Nothing leaves the machine: sample data for the app, an empty answer for anything else.
    await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.fulfill({ status: 204, body: "" }));
    if (signedIn) {
      await page.addInitScript(() => localStorage.setItem("base44_access_token", "test"));
      await page.route("**/entities/User/me", (r) => r.fulfill({ json: ME }));
    }
    await page.route("**/_serverFn/**", (r) => {
      const name = fnName(r.request().url());
      if (ANSWERS[name] === undefined) { missing.add(name); return r.fulfill({ status: 500, json: { message: `no sample answer for ${name}` } }); }
      return r.fulfill({ json: { result: ANSWERS[name] } });
    });
    await provide(page);
  },
});
export { expect };

export const SCREENS = [
  "/workspaces", "/account", "/help", "/help/credits", "/help/consent-and-licences", "/admin/support", "/admin", `/w/${T}`, `/w/${T}/onboarding`, `/w/${T}/projects`, `/w/${T}/projects/${P}`,
  `/w/${T}/projects/${P}?tab=brief`, `/w/${T}/projects/${P}?tab=tasks`, `/w/${T}/projects/${P}?tab=ads`, `/w/${T}/projects/${P}?tab=comments`, `/w/${T}/projects/${P}?tab=create`, `/w/${T}/projects/${P}?tab=scripts`, `/w/${T}/projects/${P}?tab=storyboard`, `/w/${T}/projects/${P}?tab=shorts`, `/w/${T}/projects/${P}?tab=audio`, `/w/${T}/projects/${P}?tab=music`, `/w/${T}/projects/${P}?tab=languages`, `/w/${T}/characters`, `/w/${T}/influencers`, `/w/${T}/products`,
  `/w/${T}/assets`, `/w/${T}/brands`, `/w/${T}/rights`, `/w/${T}/rights?tab=licences`, `/w/${T}/team`, `/w/${T}/credits`,
  `/w/${T}/budgets`, `/w/${T}/plan`, `/w/${T}/activity`, `/w/${T}/work`, `/w/${T}/inbox`, `/w/${T}/notifications`,
  `/w/${T}/settings`, `/w/${T}/email-templates`, `/w/${T}/escalations`, `/w/${T}/escalation-history`, `/w/${T}/escalation-analytics`,
  "/admin/plans", "/admin/credit-packs", "/admin/pricing", "/admin/profit", "/admin/competitors", "/admin/safety", "/admin/setup", "/admin/legal", "/admin/legal?doc=terms", "/admin/refunds", "/admin/refunds?id=rr_demo_01", "/admin/tax", "/admin/ad-presets", "/admin/loudness", "/admin/music-terms",
];
export const AUTH_SCREENS = ["/login", "/register", "/forgot-password", "/reset-password", "/"];

/** Wait until the app has rendered a page heading (or a sign-in form). */
export async function settle(page) {
  await page.waitForLoadState("networkidle");
  await page.locator("main h1, main h2, form").first().waitFor({ timeout: 15000 });
}
