// Meta: the Settings card for a connected account, and sending an ad as a paused campaign.
import { P, T, expect, settle, test } from "./fixtures.js";

test("settings shows the connected Meta ad account and Page", async ({ page }) => {
  await page.goto(`/w/${T}/settings`);
  await settle(page);
  const card = page.getByRole("region", { name: "Meta ad account" });
  await expect(card.getByText("Golden Touch Ads (CAD)")).toBeVisible();
  await expect(card.getByText("Golden Touch Cosmetics")).toBeVisible();
  await expect(card.getByText("Ready: ads can be sent from any project's Ads tab.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Disconnect" })).toBeVisible();
});

test("a ready ad is sent to Meta paused, after confirming the special categories", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await expect(page.getByText(/Sent .*: 1 ad, CA\$20\.00\/day, paused\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in Ads Manager" })).toHaveAttribute("href", /adsmanager\.facebook\.com/);

  await page.getByRole("button", { name: "Send to Meta, paused" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Everything arrives/)).toBeVisible();
  await dialog.getByLabel("Daily budget (CAD)").fill("25");
  await dialog.getByLabel("Countries").fill("CA, us");
  const send = dialog.getByRole("button", { name: "Send, paused" });
  await expect(send).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await page.screenshot({ path: "test-results/meta-send.png" });
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("notSpecialCategory"));
  await send.click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"CA"');
  expect(body).toContain('"US"');
  await expect(page.getByText(/Sent to Meta, paused: 2 ads/)).toBeVisible();
});

test("a send waiting on Meta's video processing says so and blocks a second send", async ({ page }) => {
  const answers = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(new URL("./fixtures/server-answers.json", import.meta.url), "utf8")));
  const meta = structuredClone(answers.getMetaConnection);
  meta.publishes.unshift({ ...meta.publishes[0], id: "pub3", status: "sending", ad_count: 1, videos_processing: 1, ads_manager_url: null, finished_at: null });
  await page.route("**/_serverFn/**", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/_serverFn/")[1];
    const name = JSON.parse(Buffer.from(decodeURIComponent(id), "base64url").toString()).export.split("_createServerFn")[0];
    return name === "getMetaConnection" ? route.fulfill({ json: { result: meta } }) : route.fallback();
  });
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await expect(page.getByText("Sending: 1 ad made, 1 video still processing in Meta. Its ad is added when Meta finishes (usually a few minutes).")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send to Meta, paused" })).toBeDisabled();
});
