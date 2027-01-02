// Ad builder: live platform checks, rights and brand-word blocks, and the ad sheet download.
import { readFileSync } from "node:fs";
import { adFingerprint } from "../src/lib/ad-claims.js";
import { P, T, expect, fnName, settle, test } from "./fixtures.js";

const LIST = JSON.parse(readFileSync(new URL("./fixtures/server-answers.json", import.meta.url), "utf8")).listAds;

test("an ad shows each platform's checks live and downloads an ad sheet once ready", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await expect(page.getByText("Meta: ready")).toBeVisible();
  await expect(page.getByText("Google Ads: ready")).toBeVisible();

  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await expect(page.getByRole("heading", { name: "Meta (Facebook and Instagram): ready" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Google Ads (responsive display): ready" })).toBeVisible();
  await expect(page.getByText("Can't be used in ads: No licence is recorded for this asset.")).toBeVisible();

  // A headline over Google's 30 characters blocks Google only; Meta just warns past 40.
  await page.getByLabel("Headline", { exact: true }).fill("Meet the serum that lasts all day long, really");
  // Any change also needs a new brand approval.
  await expect(page.getByRole("heading", { name: "Brand approval: the ad changed since it was approved" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Google Ads (responsive display): 2 to fix" })).toBeVisible();
  await expect(page.getByText("Headline is 46 characters; Google Ads allows 30.")).toBeVisible();
  await expect(page.getByText("Headline is 46 characters; Meta may cut it off after 40.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meta (Facebook and Instagram): 1 to fix" })).toBeVisible();
  await expect(page.getByText("Unsaved changes. Save before downloading.")).toBeVisible();

  // Brand kit words block every platform.
  await page.getByLabel("Headline", { exact: true }).fill("A miracle serum");
  await expect(page.getByText("Your brand kit bans: miracle.")).toHaveCount(2);

  // TikTok needs a vertical video; choosing the video makes it ready.
  await page.getByLabel("Headline", { exact: true }).fill("Meet the serum");
  await page.getByRole("checkbox", { name: "TikTok" }).click();
  await expect(page.getByText(/None of the chosen files fit TikTok/)).toBeVisible();
  await page.getByRole("checkbox", { name: "Use Serum turning.mp4" }).click();
  await expect(page.getByRole("heading", { name: "TikTok: 1 to fix" })).toBeVisible();
  await expect(page.getByText("TikTok videos need sound. Check each video has audio before uploading.")).toBeVisible();
  await page.screenshot({ path: "test-results/ads-editor.png", fullPage: true });

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Ad saved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Google Ads ad sheet" })).toBeDisabled();

  // A brand approver approves the saved version; then it can be downloaded.
  const saved = { ...LIST.ads[0], platforms: ["meta", "google", "tiktok"], asset_ids: ["a_sq", "a_wide", "a_tall"] };
  await page.route("**/_serverFn/**", (r, req) => {
    if (fnName(req.url()) !== "approveAd") return r.fallback();
    return r.fulfill({ json: { result: { ad: { ...saved, approval: { at: "2027-01-02T12:00:00.000Z", fingerprint: adFingerprint(saved), reviewed_claims: [], note: "", current: true } } } } });
  });
  await page.getByRole("button", { name: "Approve this version" }).click();
  await expect(page.getByText("Approved. It can be exported or sent now.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "TikTok: ready" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Google Ads ad sheet" }).click();
  expect((await download).suggestedFilename()).toBe("Spring-serum-launch-google.csv");
});
