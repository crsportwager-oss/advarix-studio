// Google Ads: the Settings card for a connected account, and sending an ad as a paused Display campaign.
import { P, T, expect, settle, test } from "./fixtures.js";

test("settings shows the connected Google Ads account, and lists others to switch to", async ({ page }) => {
  await page.goto(`/w/${T}/settings`);
  await settle(page);
  const card = page.getByRole("region", { name: "Google Ads account" });
  await expect(card.getByText("Golden Touch Google (123-456-7890, CAD)")).toBeVisible();
  await expect(card.getByText("Ready: ads can be sent from any project's Ads tab.")).toBeVisible();
  await card.getByRole("button", { name: "Change account" }).click();
  await card.getByRole("combobox", { name: "Google Ads account" }).click();
  await expect(page.getByRole("option", { name: "HoopMetrics (USD) · test" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "test-results/google-settings.png", fullPage: true });
});

test("a sign-in result in the address shows a fixed message, never text from the address", async ({ page }) => {
  await page.goto(`/w/${T}/settings?google=error&gcode=not_manager&reason=Call%20this%20number`);
  await settle(page);
  await expect(page.getByText("Only the workspace's owners and admins can connect Google Ads.")).toBeVisible();
  await expect(page.getByText("Call this number")).toHaveCount(0);
  await page.goto(`/w/${T}/settings?google=error&gcode=made-up`);
  await expect(page.getByText("Connecting to Google Ads failed. Try again.")).toBeVisible();
});

test("a ready ad is sent to Google Ads paused, after the EU political declaration", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await expect(page.getByText(/Sent .* to 123-456-7890: CA\$20\.00\/day, paused\./)).toBeVisible();
  await expect(page.getByText(/Google Ads refused the ad: Destination not working/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Google Ads" })).toHaveAttribute("href", "https://ads.google.com/aw/campaigns");

  await page.getByRole("button", { name: "Send to Google Ads, paused" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/it all arrives or none of it does/)).toBeVisible();
  await dialog.getByLabel("Daily budget (CAD)").fill("30");
  await dialog.getByLabel("Most per click (CAD)").fill("1.25");
  await dialog.getByLabel("Countries").fill("CA us");
  const send = dialog.getByRole("button", { name: "Send, paused" });
  await expect(send).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await page.screenshot({ path: "test-results/google-send.png" });
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("notEuPolitical"));
  await send.click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain("maxCpc");
  expect(body).toContain('{"t":0,"s":1.25}');
  expect(body).toContain('"US"');
  await expect(page.getByText(/Sent to Google Ads, paused, in account 123-456-7890/)).toBeVisible();
});
