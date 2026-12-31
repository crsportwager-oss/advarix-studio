// WCAG 2.1 A/AA and best-practice checks (axe-core) on every screen, signed in and out.
import AxeBuilder from "@axe-core/playwright";
import { AUTH_SCREENS, SCREENS, expect, settle, test } from "./fixtures.js";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];
const report = (violations) => violations.map((v) => `${v.impact} ${v.id}: ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("\n    ")}`);

for (const url of SCREENS) {
  test(`no accessibility violations: ${url}`, async ({ page, missing }) => {
    await page.goto(url);
    await settle(page);
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(report(violations)).toEqual([]);
    expect([...missing], "every server function the screen calls has a sample answer").toEqual([]);
  });
}

test.describe("signed out", () => {
  test.use({ signedIn: false });
  for (const url of AUTH_SCREENS) {
    test(`no accessibility violations: ${url}`, async ({ page }) => {
      await page.goto(url);
      await settle(page);
      const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(report(violations)).toEqual([]);
    });
  }
});
