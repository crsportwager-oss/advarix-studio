// The public legal pages: open without signing in, linked from the home page, and accessible.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures.js";

test.use({ signedIn: false });

test("the data deletion page opens without signing in, and links to the other pages", async ({ page }) => {
  const res = await page.goto("/api/public-routes/legal/data-deletion");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
  await expect(page.getByRole("heading", { level: 1, name: "Deleting your data from Advarix Studio" })).toBeVisible();
  await expect(page.getByText(/Any owner can restore it within/)).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/legal-data-deletion.png", fullPage: true });
  await page.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Advarix Studio Privacy Policy" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/legal-privacy.png", fullPage: true });
  await page.getByRole("link", { name: /Terms/ }).first().click();
  await expect(page.getByText(/hasn't been published yet\./)).toBeVisible();
  expect((await page.goto("/api/public-routes/legal/secrets")).status()).toBe(404);
});

test("the home page links to the legal pages", async ({ page }) => {
  await page.goto("/");
  const legal = page.getByRole("navigation", { name: "Legal" });
  await expect(legal.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/api/public-routes/legal/privacy");
  await expect(legal.getByRole("link", { name: "Deleting your data" })).toHaveAttribute("href", "/api/public-routes/legal/data-deletion");
});
