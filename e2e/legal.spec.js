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
  await expect(legal.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  await expect(legal.getByRole("link", { name: "Deleting your data" })).toHaveAttribute("href", "/api/public-routes/legal/data-deletion");
});

test("/privacy opens without signing in, reads well on a phone, and jumps to #data-deletion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const res = await page.goto("/privacy#data-deletion");
  expect(res.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Advarix Studio Privacy Policy" })).toBeVisible();
  const section = page.locator("h2#data-deletion");
  await expect(section).toHaveText("Deleting your data");
  await expect(section).toBeInViewport();
  // Nothing wider than the screen: long lines wrap, a wide table scrolls inside its own box.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/privacy-mobile-deletion.png" });
  await page.goto("/privacy");
  await page.screenshot({ path: "test-results/privacy-mobile-top.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "test-results/privacy-desktop.png" });
});

test("the sign-in and sign-up screens link to the privacy policy", async ({ page }) => {
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  }
  await page.screenshot({ path: "test-results/privacy-link-register.png" });
});
