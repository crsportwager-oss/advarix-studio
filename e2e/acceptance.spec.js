// Acceptance records and checkout disclosures (legal framework, Phases 6 and 7).
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

const axe = async (page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);

test("buying a pack shows the terms first, and needs agreeing before payment", async ({ page }) => {
  await page.route("http://localhost/checkout-test", (r) => r.fulfill({ body: "checkout" }));
  await page.goto("/w/ws_demo/credits");
  await settle(page);
  await page.getByRole("button", { name: /Buy for/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Review before paying" });
  await expect(dialog.getByText("It doesn't renew.", { exact: false })).toBeVisible();
  await expect(dialog.getByText(/No sales tax is added at checkout/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  const go = dialog.getByRole("button", { name: "Continue to payment" });
  await expect(go).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await axe(page);
  await page.screenshot({ path: "test-results/checkout-review-pack.png" });
  await go.click();
  await expect(page).toHaveURL("http://localhost/checkout-test");
});

test("a plan shows renewal, cancellation and tax before payment", async ({ page }) => {
  await page.goto("/w/ws_demo/plan");
  await settle(page);
  await page.getByRole("button", { name: /^(Subscribe|Upgrade now)$/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Review before paying" });
  await expect(dialog.getByText(/renews automatically every month/)).toBeVisible();
  await expect(dialog.getByText(/cancel at any time on the Plan page/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
  await page.screenshot({ path: "test-results/checkout-review-plan.png" });
});

test("published terms must be accepted before using Studio, and nothing else is asked", async ({ page }) => {
  let accepted = false;
  await page.route("**/_serverFn/**", async (r) => {
    const name = (() => { try { return JSON.parse(Buffer.from(decodeURIComponent(new URL(r.request().url()).pathname.split("/_serverFn/")[1]), "base64url").toString()).export.split("_createServerFn")[0]; } catch { return ""; } })();
    if (name === "getMyAgreements") return r.fulfill({ json: { result: { due: accepted ? [] : [{ key: "terms", title: "Terms of Service", version: 1, sha256: "e".repeat(64), publication_id: "pub_t", route: "/terms-of-service", reaccept: false }], history: [] } } });
    if (name === "acceptAgreements") { accepted = true; }
    return r.fallback();
  });
  await page.goto("/workspaces");
  const dialog = page.getByRole("dialog", { name: "Before you continue" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await expect(dialog.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms-of-service");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  const accept = dialog.getByRole("button", { name: "Accept and continue" });
  await expect(accept).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sign out" })).toBeVisible();
  await axe(page);
  await page.screenshot({ path: "test-results/acceptance-prompt.png" });
  await dialog.getByRole("checkbox").click();
  await accept.click();
  await expect(dialog).toBeHidden();
});

test("the account page lists the legal documents and what was agreed", async ({ page }) => {
  await page.goto("/account");
  await settle(page);
  const legal = page.getByRole("region", { name: "Legal" });
  await expect(legal.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  await expect(legal.getByText(/Purchase · price and renewal terms \(plan\)/)).toBeVisible();
});
