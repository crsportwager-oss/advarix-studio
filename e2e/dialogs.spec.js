// Open dialogs and menus pass the same accessibility checks as the screens behind them.
import AxeBuilder from "@axe-core/playwright";
import { T, expect, settle, test } from "./fixtures.js";

const CASES = [
  ["/workspaces", "button", /new workspace/i],
  [`/w/${T}/projects`, "button", /new project/i],
  [`/w/${T}/brands`, "button", /new brand kit/i],
  [`/w/${T}/rights`, "button", /record consent/i],
  [`/w/${T}/budgets`, "button", /new team/i],
  [`/w/${T}`, "button", /account menu/i],
  [`/w/${T}`, "button", /notifications/i],
  [`/w/${T}/settings`, "button", /delete workspace/i],
  ["/account", "button", /delete my account/i],
];

for (const [url, role, name] of CASES) {
  test(`${url}: ${name.source} is accessible when open`, async ({ page }) => {
    await page.goto(url);
    await settle(page);
    await page.getByRole(role, { name }).first().click();
    await expect(page.locator("[role=dialog],[role=alertdialog],[role=menu]").first()).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${v.impact} ${v.id}: ${v.help}`)).toEqual([]);
  });
}
