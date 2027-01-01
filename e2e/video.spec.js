// Making a video: the Images/Video switch, length and shape, the price, and a video still being made.
import { P, T, expect, settle, test } from "./fixtures.js";

test("choosing video asks for a length and shape and prices it per second", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=create`);
  await settle(page);
  await expect(page.getByText("Making your video. This page checks every few seconds.")).toBeVisible();

  await page.getByRole("radio", { name: "Video" }).click();
  await expect(page.getByRole("heading", { name: "Make a video" })).toBeVisible();
  await expect(page.getByText("20 credits per second")).toBeVisible();
  await page.getByLabel("Describe what you want").fill("The serum bottle turning slowly on marble");
  await page.getByRole("radio", { name: "10 seconds" }).click();
  await page.getByRole("combobox", { name: "Shape" }).click();
  await page.getByRole("option", { name: "Portrait 9:16" }).click();
  await expect(page.getByRole("button", { name: "Get price (up to 200 credits)" })).toBeVisible();
  await page.screenshot({ path: "test-results/video-create.png" });

  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("runway.video"));
  await page.getByRole("button", { name: /Get price/ }).click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain("portrait");
  expect(body).toContain(`{"t":0,"s":10},{"t":1,"s":"portrait"}`); // count 10 seconds, then the shape
});
