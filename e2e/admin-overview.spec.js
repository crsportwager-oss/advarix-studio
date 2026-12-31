// Platform admin overview: what needs attention leads to the right page.
import { expect, settle, test } from "./fixtures.js";

test("the overview lists what needs attention and links to it", async ({ page }) => {
  await page.goto("/admin");
  await settle(page);
  const attention = page.getByRole("region", { name: "Needs attention" }).or(page.locator("section[aria-labelledby=attention-h]"));
  await expect(attention.getByText("1 setup check has a problem.")).toBeVisible();
  await expect(page.getByText("148", { exact: true })).toBeVisible();
  await expect(page.getByText("$315.00")).toBeVisible();
  await page.screenshot({ path: "test-results/admin-overview.png", fullPage: true });
  await attention.getByRole("link", { name: /support requests are waiting/ }).click();
  await expect(page).toHaveURL(/\/admin\/support$/);
});
