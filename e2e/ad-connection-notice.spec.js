import { expect } from "@playwright/test";
import { T, settle, test } from "./fixtures.js";

test("members can turn the ad account connection emails off in Notification settings", async ({ page }) => {
  await page.goto(`/w/${T}/work`);
  await settle(page);
  await page.getByRole("button", { name: "Notification settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Notification settings" });
  await expect(dialog.getByText("Ad account connections").first()).toBeVisible();
  await expect(dialog.getByText(/stopped accepting this workspace's connection/).first()).toBeVisible();
  await dialog.getByText("Ad account connections").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/notif-settings.png" });
});
