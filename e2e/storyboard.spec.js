// Storyboard tab (Section 22): panels in shot order, per-panel previews, approval before video, reordering.
import AxeBuilder from "@axe-core/playwright";
import { P, T, expect, settle, test } from "./fixtures.js";

const open = async (page) => {
  await page.goto(`/w/${T}/projects/${P}?tab=storyboard`);
  await settle(page);
  await page.getByRole("button", { name: /Copper bottle launch/ }).click();
  await expect(page.getByRole("heading", { name: "Copper bottle launch" })).toBeVisible();
};
const shot = (page, n) => page.getByRole("listitem", { name: `Shot ${n}` });

test("panels show their details, totals and expected video cost", async ({ page, missing }) => {
  await open(page);
  await expect(page.getByText("All videos, expected")).toBeVisible();
  await expect(page.getByText("2,880 credits")).toBeVisible(); // 20 seconds × 144
  await expect(page.getByText(/A panel uses script lines that have since been changed or removed/)).toBeVisible();
  await expect(shot(page, 1).getByText("Approved")).toBeVisible();
  await expect(shot(page, 1).getByRole("img", { name: "Preview of shot 1" })).toBeVisible();
  await expect(shot(page, 2).getByRole("button", { name: /Render video · 1,440 credits/ })).toBeVisible();
  await page.screenshot({ path: "test-results/storyboard.png", fullPage: true });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  expect([...missing]).toEqual([]);
});

test("a video can't be rendered from an unapproved panel unless approval is skipped", async ({ page }) => {
  await open(page);
  const render = shot(page, 2).getByRole("button", { name: /Render video/ });
  await expect(render).toBeDisabled();
  await expect(shot(page, 1).getByRole("button", { name: /Render video/ })).toBeEnabled(); // approved
  await shot(page, 2).getByRole("checkbox", { name: "Render shot 2 without approval" }).click();
  await expect(render).toBeEnabled();
  // Server function bodies are seroval-encoded: strings as "s":"…", true as {"t":2,"s":2}.
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"p2"'));
  await render.click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"s":"final"');
  expect(body).toMatch(/"skipApproval"\].*\{"t":2,"s":2\}/);
  await expect(page.getByRole("dialog").getByText(/You chose to render it anyway/)).toBeVisible();
});

test("a panel's preview is priced and approved on its own", async ({ page }) => {
  await open(page);
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"preview"'));
  await shot(page, 3).getByRole("button", { name: /Make preview · 6 credits/ }).click();
  expect((await sent).postData()).toContain('"s":"p3"');
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Only this panel is priced and charged: a preview image.")).toBeVisible();
  await dialog.getByRole("button", { name: "Approve and make" }).click();
  await expect(page.getByText("Done. 6 credits used.")).toBeVisible();
});

test("panels can be approved, edited and moved", async ({ page }) => {
  await open(page);
  const approve = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"approved","revision"'));
  await shot(page, 2).getByRole("button", { name: "Approve" }).click();
  expect((await approve).postData()).toContain('"s":"p2"');

  const moved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"panelId","step"'));
  await page.getByRole("button", { name: "Move shot 2 earlier" }).click();
  expect((await moved).postData()).toContain('{"t":0,"s":-1}');
  await expect(page.getByRole("button", { name: "Move shot 1 earlier" })).toBeDisabled();

  await page.getByRole("button", { name: "Edit shot 1" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/This panel is approved. Changing what it shows withdraws the approval./)).toBeVisible();
  await dialog.getByLabel("Camera").fill("Wide shot, low angle");
  await dialog.getByRole("button", { name: "Ama headshot.jpg" }).click();
  await expect(dialog.getByRole("button", { name: "Unlicensed.jpg" })).toBeDisabled();
  const saved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Wide shot, low angle"));
  await dialog.getByRole("button", { name: "Save panel" }).click();
  expect((await saved).postData()).toContain('"s":"ref1"');
});
