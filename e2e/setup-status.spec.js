// Setup status: optional formats and Meta appear without counting as gaps; a Meta problem shows its fix.
import { expect, settle, test } from "./fixtures.js";

test("optional items are listed apart from the required ones, and Meta problems say how to fix them", async ({ page }) => {
  await page.goto("/admin/setup");
  await settle(page);
  await expect(page.getByRole("status")).toContainText("1 optional not set up");
  const video = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Video (Runway)" }) });
  await expect(video.getByText("Optional, not set up")).toBeVisible();
  await expect(video.getByText(/add RUNWAY_API_KEY in Base44's Secrets/)).toBeVisible();
  const sends = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Meta connections and sends" }) });
  await expect(sends.getByText("Needs fixing")).toBeVisible();
  await expect(sends.getByText(/1 failed send in the last 7 days/)).toBeVisible();
  await expect(sends.getByText(/meta publish failed/)).toBeVisible();
  await page.screenshot({ path: "test-results/setup-status.png", fullPage: true });
});
