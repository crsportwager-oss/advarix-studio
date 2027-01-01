// Tax records (legal framework, Phase 2): collection is off and says why, sales and refunds are listed
// and exported, and a registration can only be saved after confirming where it comes from.
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

test("the tax page shows collection off, the records and their totals", async ({ page }) => {
  await page.goto("/admin/tax?from=2026-01-01&to=2026-12-31");
  await settle(page);
  await expect(page.getByRole("note")).toContainText("Tax collection: off");
  await expect(page.getByRole("note")).toContainText("No sales tax is added at checkout");
  const table = page.getByRole("table", { name: "Sales and refunds" });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.getByText("Refund", { exact: true })).toBeVisible();
  await expect(page.getByText("-$99.00").or(page.getByText("−$99.00")).first()).toBeVisible();
  await expect(page.getByText("$49.00").first()).toBeVisible();
  await expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/tax-admin.png", fullPage: true });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("advarix-tax-records-2026-01-01-to-2026-12-31.csv");
});

test("a registration needs confirming where it comes from", async ({ page }) => {
  await page.goto("/admin/tax");
  await settle(page);
  await page.getByRole("button", { name: "Add registration" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Recording it doesn't start collecting tax.")).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await expect(save).toBeEnabled();
});

test("checkout shows the tax disclosure next to prices", async ({ page }) => {
  await page.goto("/w/ws_demo/credits");
  await settle(page);
  await expect(page.getByText(/No sales tax is added at checkout: the price shown is the total you pay\./).first()).toBeVisible();
});
