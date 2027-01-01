// The project Details tab and the landing page show each format's real status: images and voice are
// available, video is coming soon, and nothing unplanned (music) is listed.
import AxeBuilder from "@axe-core/playwright";
import { P, T, expect, settle, test } from "./fixtures.js";

test("the project Details tab shows which formats are available, and opens Create", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}`);
  await settle(page);
  const create = page.locator("section", { has: page.getByRole("heading", { name: "Create", exact: true }) });
  await expect(create.getByText("Generation is being connected")).toHaveCount(0);
  for (const [name, status] of [["Images", "Available now"], ["Voice", "Available now"], ["Video", "Coming soon"]]) {
    await expect(create.getByRole("listitem").filter({ hasText: name })).toContainText(status);
  }
  await expect(create.getByText("Music")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await create.screenshot({ path: "test-results/project-details-formats.png" });
  await create.getByRole("button", { name: "Open Create" }).click();
  await expect(page).toHaveURL(/tab=create/);
});

test.describe("signed out", () => {
  test.use({ signedIn: false });
  test("the landing page lists voice as available and video as coming soon", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Images, voice-overs and ads are available now; video is coming soon.", { exact: false })).toBeVisible();
    const voice = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Voice" }) });
    if (await voice.count()) await expect(voice.first()).toContainText("Available now");
    await page.screenshot({ path: "test-results/landing-formats.png", fullPage: true });
  });
});
