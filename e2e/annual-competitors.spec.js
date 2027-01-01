// Pricing v2.1 phase 5: yearly prices switched on separately with their own credits and margin check
// (Section 16), the yearly refund calculator, and competitor comparison with suggestions staff approve
// (Section 29).
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

const sent = (page) => {
  const bodies = [];
  page.on("request", (r) => { if (r.url().includes("_serverFn") && r.method() === "POST") bodies.push(r.postData() ?? ""); });
  return bodies;
};
const axe = async (page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);

test("a yearly price stays off sale until switched on, with its own credits and a thin-margin warning", async ({ page }) => {
  const bodies = sent(page);
  await page.goto("/admin/plans");
  await settle(page);
  await expect(page.getByText(/\$799\.90 · off sale/)).toBeVisible();
  await page.getByRole("button", { name: "Edit Studio" }).click();
  const dialog = page.getByRole("dialog");
  const sell = dialog.getByRole("switch", { name: "Sell the yearly price" });
  await expect(sell).not.toBeChecked();
  await expect(dialog.getByText(/leaves almost nothing for storage, hosting and support/)).toBeVisible();
  await dialog.getByLabel("Yearly credits / month").fill("20000");
  await expect(dialog.getByText(/leaves almost nothing/)).toHaveCount(0);
  await sell.click();
  await axe(page);
  await page.screenshot({ path: "test-results/annual-plan.png" });
  await dialog.getByRole("button", { name: "Save plan" }).click();
  await expect(page.getByText("Plan saved")).toBeVisible();
  expect(bodies.some((b) => b.includes("yearly_enabled") && b.includes("20000"))).toBe(true);
});

test("the yearly refund calculator refunds only months whose credits weren't added", async ({ page }) => {
  await page.goto("/admin/plans");
  await settle(page);
  await page.getByLabel("Yearly price paid (USD)").fill("199.90");
  await page.getByLabel("Months of credits added").fill("3");
  await expect(page.getByText("$149.92")).toBeVisible();
  await expect(page.getByText(/9 unused months; \$49\.98 kept for 3 used/)).toBeVisible();
});

test("staff compare competitors, approve a suggestion without any price changing, and edit a competitor", async ({ page }) => {
  const bodies = sent(page);
  await page.goto("/admin/competitors");
  await settle(page);
  await expect(page.getByText(/Don't add logos/)).toBeVisible();
  await expect(page.getByText(/Creator at \$20\.00 a month is 82% above/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Competitor platforms" }).getByText("Alpha Images", { exact: true })).toBeVisible();
  await expect(page.getByText("Never checked")).toBeVisible();
  await axe(page);
  await page.screenshot({ path: "test-results/competitors.png", fullPage: true });
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/Approved\. Nothing has changed yet/)).toBeVisible();
  expect(bodies.some((b) => b.includes("approved") && b.includes("price-high"))).toBe(true);

  await page.getByRole("button", { name: "Edit Alpha Images" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Current offers").fill("");
  await dialog.getByLabel(/I checked every figure against the source today/).check();
  await axe(page);
  await page.screenshot({ path: "test-results/competitor-edit.png" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Competitor saved")).toBeVisible();
  expect(bodies.some((b) => b.includes("verifiedNow") && b.includes("Alpha Images"))).toBe(true);
});

test("a new competitor with prices needs its source and how it was collected", async ({ page }) => {
  await page.goto("/admin/competitors");
  await settle(page);
  await page.getByRole("button", { name: "Add competitor" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Delta");
  await dialog.getByRole("button", { name: "Add plan" }).click();
  await dialog.getByLabel("Plan", { exact: true }).fill("Pro");
  await dialog.getByLabel("$ / month").fill("25");
  await expect(dialog.getByText("Add the page the prices came from.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await dialog.getByLabel("Pricing page the figures came from").fill("https://delta.example/pricing");
  await dialog.getByRole("combobox", { name: "How they were collected" }).click();
  await page.getByRole("option", { name: "Read by hand from the public page" }).click();
  await expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
});
