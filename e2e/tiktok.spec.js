// TikTok: the Settings card for a connected ad account, and uploading an ad's videos and identity.
import { P, T, expect, settle, test } from "./fixtures.js";

test("settings shows the connected TikTok ad account, and lists others to switch to", async ({ page }) => {
  await page.goto(`/w/${T}/settings`);
  await settle(page);
  const card = page.getByRole("region", { name: "TikTok ad account" });
  await expect(card.getByText("Golden Touch TikTok (7001234567890)")).toBeVisible();
  await expect(card.getByText("Ready: ads' videos can be uploaded from any project's Ads tab.")).toBeVisible();
  await card.getByRole("button", { name: "Change ad account" }).click();
  await card.getByRole("combobox", { name: "TikTok ad account" }).click();
  await expect(page.getByRole("option", { name: "HoopMetrics TikTok (7009998887776)" })).toBeVisible();
  await page.keyboard.press("Escape");
  await card.screenshot({ path: "test-results/tiktok-settings.png" });
});

test("a TikTok sign-in result in the address shows a fixed message, never text from the address", async ({ page }) => {
  await page.goto(`/w/${T}/settings?tiktok=error&tcode=no_accounts&reason=Call%20this%20number`);
  await settle(page);
  await expect(page.getByText("That TikTok sign-in didn't give Studio access to any ad account. Connect again and choose at least one.")).toBeVisible();
  await expect(page.getByText("Call this number")).toHaveCount(0);
  await page.goto(`/w/${T}/settings?tiktok=error&tcode=made-up`);
  await expect(page.getByText("Connecting to TikTok failed. Try again.")).toBeVisible();
});

test("a ready TikTok ad's videos are uploaded with the chosen name and picture", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Serum TikTok/ }).click();
  await expect(page.getByText(/Uploaded .* to 7001234567890: 1 video, shown as Golden Touch\./)).toBeVisible();
  await expect(page.getByText(/video_url is not accessible/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open TikTok Ads Manager" })).toHaveAttribute("href", "https://ads.tiktok.com/");

  await page.getByRole("button", { name: "Upload to TikTok" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/nothing runs or spends/)).toBeVisible();
  const name = dialog.getByLabel("Name shown on the ad");
  await expect(name).toHaveValue("Golden Touch");
  await dialog.getByRole("combobox", { name: "Profile picture" }).click();
  // Only square images with rights are offered.
  await expect(page.getByRole("option", { name: "Serum banner.png" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Press photo.jpg" })).toHaveCount(0);
  await page.getByRole("option", { name: "Serum hero.jpg" }).click();
  await name.fill("");
  await expect(dialog.getByRole("button", { name: "Upload" })).toBeDisabled();
  await name.fill("Golden Touch Cosmetics");
  await page.screenshot({ path: "test-results/tiktok-upload.png" });
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("avatarAssetId"));
  await dialog.getByRole("button", { name: "Upload" }).click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain("Golden Touch Cosmetics");
  expect(body).toContain("a_sq");
  await expect(page.getByText(/Uploaded 1 video to TikTok ad account 7001234567890/)).toBeVisible();
});

test("when TikTok refuses Studio's access, Settings and the Ads tab ask to connect again", async ({ page }) => {
  const answers = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(new URL("./fixtures/server-answers.json", import.meta.url), "utf8")));
  const tiktok = structuredClone(answers.getTikTokConnection);
  tiktok.connection.needsReconnect = true;
  await page.route("**/_serverFn/**", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/_serverFn/")[1];
    const name = JSON.parse(Buffer.from(decodeURIComponent(id), "base64url").toString()).export.split("_createServerFn")[0];
    return name === "getTikTokConnection" ? route.fulfill({ json: { result: tiktok } }) : route.fallback();
  });
  await page.goto(`/w/${T}/settings`);
  await settle(page);
  const card = page.getByRole("region", { name: "TikTok ad account" });
  await expect(card.getByText(/TikTok refused Studio's access, so nothing can be sent/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Connect again" })).toBeVisible();
  await expect(card.getByText(/^Ready:/)).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Change ad account" })).toHaveCount(0);
  await card.screenshot({ path: "test-results/tiktok-refused.png" });

  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Serum TikTok/ }).click();
  await expect(page.getByText(/TikTok refused Studio's access\. To upload this ad's videos to TikTok,/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload to TikTok" })).toHaveCount(0);
});
