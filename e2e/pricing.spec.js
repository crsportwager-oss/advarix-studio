// Pricing v2.1 phase 2: plans and packs drafts, margins after fees, free credits, and checkout terms.
import AxeBuilder from "@axe-core/playwright";
import { T, expect, settle, test } from "./fixtures.js";

test("admins add the pricing document's drafts, see margins after fees, and set free credits", async ({ page }) => {
  await page.goto("/admin/credit-packs");
  await settle(page);
  await expect(page.getByRole("columnheader", { name: "Margin after fees" })).toBeVisible();
  await page.getByRole("button", { name: "Add pricing document drafts" }).click();
  await expect(page.getByText("Added 4 plans and 9 packs as drafts. Switch each one on when you're ready.")).toBeVisible();
  const free = page.getByRole("region", { name: "Free credits for new accounts" });
  await expect(free.getByText(/Up to \$100\.00 of generation a month, enough for 1,000 new accounts\. Used this month: 2,300/)).toBeVisible();
  await free.getByLabel("Monthly budget (credits)").fill("200000");
  await free.getByLabel("Expire after (days)").fill("90");
  await free.getByRole("button", { name: "Save free credits" }).click();
  await expect(page.getByText("Free credits saved")).toBeVisible();
  // Let the toasts finish fading in: axe reads half-faded text as low contrast.
  await page.waitForFunction(() => [...document.querySelectorAll("[data-sonner-toast]")].every((t) => getComputedStyle(t).opacity === "1"));
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await free.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-free-credits.png", fullPage: true });
});

test("the plan page states the price, currency, renewal and tax before checkout, and that plan credits don't roll over", async ({ page }) => {
  await page.goto(`/w/${T}/plan`);
  await settle(page);
  await expect(page.getByText(/USD today, then every month from .+ until you cancel\. No sales tax is added at checkout: the price shown is the total you pay\./).first()).toBeVisible();
  await expect(page.getByText(/unused plan credits don't roll over\. Credits bought in packs never expire/)).toBeVisible();
  await page.screenshot({ path: "test-results/plan-terms.png", fullPage: true });
});
