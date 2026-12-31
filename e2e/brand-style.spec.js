// The brand kit's image style is shown, can be switched off for a job, and is listed on the approval.
import { P, T, expect, settle, test } from "./fixtures.js";

test("the brand style is visible, optional, and shown again before approval", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}`);
  await settle(page);
  await page.getByRole("tab", { name: "Create" }).click();
  const toggle = page.getByRole("switch", { name: /Golden Touch brand style/ });
  await expect(toggle).toBeChecked();
  await expect(page.getByText(/Added to your description: Brand style: Soft natural light/)).toBeVisible();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.getByLabel("Describe what you want").fill("A gold serum bottle on marble");
  await page.screenshot({ path: "test-results/brand-style-form.png" });
  await page.getByRole("button", { name: /price/i }).click();
  await expect(page.getByRole("region", { name: "Approve this job" })).toContainText("Includes the brand style: Brand style: Soft natural light");
});
