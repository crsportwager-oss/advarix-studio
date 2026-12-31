// Keyboard-only use: skip link, focus after navigation, tabs, dialogs, visible focus.
import { SCREENS, T, expect, settle, test } from "./fixtures.js";

const active = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return { tag: a.tagName, text: (a.innerText || a.getAttribute("aria-label") || "").trim(), inMain: !!a.closest("main"), inDialog: !!a.closest("[role=dialog],[role=alertdialog]") };
});

test("skip link is the first Tab stop and jumps to the page heading", async ({ page }) => {
  await page.goto(`/w/${T}`);
  await settle(page);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  expect((await skip.boundingBox()).width).toBeGreaterThan(50);
  await page.keyboard.press("Enter");
  expect(await active(page)).toMatchObject({ tag: "H1", inMain: true });
  await page.keyboard.press("Tab");
  expect((await active(page)).inMain).toBe(true);
});

test("moving to another page puts focus on its heading", async ({ page }) => {
  await page.goto(`/w/${T}`);
  await settle(page);
  await page.locator("aside a", { hasText: "Projects" }).first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main h1")).toHaveText("Projects");
  await expect.poll(() => active(page)).toMatchObject({ tag: "H1", text: "Projects" });
});

test("arrow keys move between project tabs without losing focus", async ({ page }) => {
  await page.goto(`/w/${T}/projects/proj_1`);
  await settle(page);
  await page.getByRole("tab", { name: "Brief" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Create" })).toBeFocused();
  await page.waitForTimeout(500); // focus must not jump to the heading when only the tab changes
  await expect(page.getByRole("tab", { name: "Create" })).toBeFocused();
});

test("a dialog opened by keyboard traps focus and returns it on Escape", async ({ page }) => {
  await page.goto(`/w/${T}/projects`);
  await settle(page);
  const button = page.getByRole("button", { name: /new project/i }).first();
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  expect((await active(page)).inDialog).toBe(true);
  for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
  expect((await active(page)).inDialog).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("menus open, move and close by keyboard, returning focus", async ({ page }) => {
  await page.goto(`/w/${T}`);
  await settle(page);
  const trigger = page.getByRole("button", { name: /account menu/i });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement.closest("[role=menu]"))).toBe(true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("every Tab stop shows a visible focus indicator", async ({ page }) => {
  test.setTimeout(180_000);
  const noRing = [];
  for (const url of SCREENS.slice(0, 14)) {
    await page.goto(url);
    await settle(page);
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press("Tab");
      const r = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const look = () => { const c = getComputedStyle(el); return [c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0 ? c.outlineColor + c.outlineWidth : "", c.boxShadow, c.backgroundColor, c.borderColor, c.textDecorationLine, c.color].join("|"); };
        const focused = look(); el.blur(); const plain = look(); el.focus({ preventScroll: true });
        return focused === plain ? `${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute("aria-label") || el.id || "").trim().split("\n")[0].slice(0, 40)}"` : "";
      });
      if (r === null) break;
      if (r) noRing.push(`${url}: ${r}`);
    }
  }
  expect(noRing).toEqual([]);
});
