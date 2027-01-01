// The project Details tab and the landing page show each format's real status (all three are available),
// and nothing unplanned (music) is listed.
import AxeBuilder from "@axe-core/playwright";
import { P, T, expect, settle, test } from "./fixtures.js";

test("the project Details tab shows which formats are available, and opens Create", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}`);
  await settle(page);
  const create = page.locator("section", { has: page.getByRole("heading", { name: "Create", exact: true }) });
  await expect(create.getByText("Generation is being connected")).toHaveCount(0);
  for (const [name, status] of [["Images", "Available now"], ["Voice", "Available now"], ["Video", "Available now"]]) {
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
  test("the landing page lists video and voice as available", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Images, video, voice-overs and ads are all available now.", { exact: false })).toBeVisible();
    await expect(page.getByText("Coming soon")).toHaveCount(0);
    await page.screenshot({ path: "test-results/landing-formats.png", fullPage: true });
  });
});
