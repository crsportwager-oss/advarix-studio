// Pricing v2.1 phase 3: model prices with a review step, history and rollback, staff roles, the admin
// history, a review step for live packs, and the customer's billing summary.
import AxeBuilder from "@axe-core/playwright";
import { T, expect, settle, test } from "./fixtures.js";

/** Bodies of the server calls the page sends (their URLs don't name the function). */
const sent = (page) => {
  const bodies = [];
  page.on("request", (r) => { if (r.url().includes("_serverFn") && r.method() === "POST") bodies.push(r.postData() ?? ""); });
  return bodies;
};

test("finance staff change a model price after reviewing it, and can bring back an earlier one", async ({ page }) => {
  await page.goto("/admin/pricing");
  await settle(page);
  await expect(page.getByText(/Image price never checked against the provider's page/)).toBeVisible();
  await expect(page.getByText(/150 credits from/)).toBeVisible(); // the scheduled video change
  await expect(page.getByText(/fin@example.com/)).toBeVisible(); // recent admin changes
  await page.getByRole("button", { name: "Change the price of Image" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Credits per image").fill("60");
  await expect(dialog.getByText(/Margin per image:/)).toBeVisible();
  await dialog.getByRole("button", { name: "Review change" }).click();
  const review = dialog.getByRole("region", { name: "Review this change" }).or(dialog.locator("section[aria-labelledby=review-h]"));
  await expect(review.getByText("Credits per unit")).toBeVisible();
  await expect(review.getByText("60", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/pricing-review.png", fullPage: true });
  await dialog.getByRole("button", { name: "Confirm change" }).click();
  await expect(page.getByText("Price saved")).toBeVisible();

  await page.getByRole("button", { name: "Price history for Image" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use this price again" }).click();
  await expect(page.getByText(/Bring back 40 credits per image/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Earlier price brought back")).toBeVisible();
  await page.screenshot({ path: "test-results/pricing-centre.png", fullPage: true });
});

test("changing a pack that's on sale needs a second confirmation", async ({ page }) => {
  const bodies = sent(page);
  await page.goto("/admin/credit-packs");
  await settle(page);
  await page.getByRole("button", { name: "Edit Starter" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Price (USD)").fill("10");
  await expect(dialog.getByText(/Margin after fees if every credit is used/)).toBeVisible();
  await dialog.getByRole("button", { name: "Review change" }).click();
  await expect(dialog.getByText("$9.00")).toBeVisible();
  await expect(dialog.getByText("$10.00")).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm change" }).click();
  await expect(page.getByText("Pack saved")).toBeVisible();
  expect(bodies.some((b) => b.includes("confirmed") && b.includes("1000"))).toBe(true);
});

test("administrators give people support or finance roles", async ({ page }) => {
  await page.goto("/admin");
  await settle(page);
  const staff = page.locator("section[aria-labelledby=staff-h]");
  await expect(staff.getByText("help@example.com")).toBeVisible();
  await staff.getByLabel("Email").fill("fin@example.com");
  await staff.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Finance" }).click();
  await staff.getByRole("button", { name: "Add staff" }).click();
  await expect(page.getByText("Staff member saved")).toBeVisible();
  await staff.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-staff.png" });
});

test("customers see credits by type and expiry, their plan and next payment, what credits can make, storage and spend by project", async ({ page }) => {
  await page.goto(`/w/${T}/credits`);
  await settle(page);
  const types = page.locator("section[aria-labelledby=types-h]");
  await expect(types.getByText("Plan credits")).toBeVisible();
  await expect(types.getByText(/1,200 expire .* They don't roll over\./)).toBeVisible();
  await expect(types.getByText("Never expire.")).toBeVisible();
  await expect(page.getByText(/\$20\.00 on /)).toBeVisible();
  await expect(page.getByRole("link", { name: "Upgrade, downgrade or cancel" })).toBeVisible();
  await expect(page.getByText("44 images")).toBeVisible();
  await expect(page.getByText("15 seconds")).toBeVisible();
  await expect(page.getByText(/3\.20 GB used of 20\.00 GB/)).toBeVisible();
  await expect(page.getByText("Spring glow launch")).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/credits-summary.png", fullPage: true });
});
