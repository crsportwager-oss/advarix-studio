// Legal framework, Phase 5: unpublished policies stay unpublished, the privacy policy stays live, and the
// legal review dashboard shows each document's status and records counsel's decisions only with confirmation.
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

const axe = async (page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);

test.describe("signed out", () => {
  test.use({ signedIn: false });
  test("policies awaiting review say they aren't published, and show no draft text", async ({ page }) => {
    for (const [path, title] of [["/terms-of-service", "Terms of Service"], ["/refund-policy", "Refund and Cancellation Policy"], ["/tax-policy", "Tax Policy"], ["/cookie-policy", "Cookie Policy"], ["/acceptable-use", "AI Services and Acceptable Use Policy"]]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByText("This page isn't published yet.")).toBeVisible();
      await expect(page.getByText("[decision]")).toHaveCount(0);
    }
    await axe(page);
  });
  test("the privacy policy stays live, and /privacy-policy leads to it", async ({ page }) => {
    await page.goto("/privacy-policy");
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.locator("#data-deletion")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Deleting your data" })).toBeVisible();
  });
});

test("the dashboard lists every document with its review and live status", async ({ page }) => {
  await page.goto("/admin/legal");
  await settle(page);
  await expect(page.getByRole("note")).toContainText("not lawyers");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(11);
  await expect(rows.filter({ hasText: "Privacy Policy" })).toContainText("Live · published before counsel review");
  await expect(rows.filter({ hasText: "Terms of Service" })).toContainText("Awaiting lawyer review");
  await expect(rows.filter({ hasText: "Data Processing Agreement" })).toContainText("Contract template");
  await axe(page);
  await page.screenshot({ path: "test-results/legal-dashboard.png", fullPage: true });
});

test("a version awaiting counsel can only have a decision recorded after confirming it", async ({ page }) => {
  await page.goto("/admin/legal?doc=terms");
  await settle(page);
  await expect(page.getByRole("heading", { name: "Version 2" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await expect(page.getByText("A. Counsel, Example LLP")).toBeVisible();
  await page.getByRole("button", { name: "Record counsel's decision" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Record decision" })).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await expect(dialog.getByRole("button", { name: "Record decision" })).toBeEnabled();
  await axe(page);
  await page.screenshot({ path: "test-results/legal-decision.png" });
});
