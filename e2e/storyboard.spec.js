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

test("the shot graph shows scenes with continuity, timing and links, and scenes can be edited", async ({ page, missing }) => {
  await open(page);
  await page.getByRole("tab", { name: "Shot graph" }).click();
  const kitchen = page.getByRole("listitem", { name: "Scene 1: Kitchen, morning" });
  await expect(kitchen.getByText("00:00–00:05 · 5 s · 1 shot")).toBeVisible();
  await expect(kitchen.getByText("Ama: white hoodie")).toBeVisible();
  await expect(kitchen.getByText("Audio: Afrobeat bed starts")).toBeVisible();
  const street = page.getByRole("listitem", { name: "Scene 2: Street" });
  await expect(street.getByText("Continues from shot 1")).toBeVisible();
  await expect(street.getByText(/· 10 s · Dissolve in/)).toBeVisible();
  await page.screenshot({ path: "test-results/shot-graph.png", fullPage: true });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  await street.getByRole("button", { name: "Continuity" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Added to the description of all 1 shot in this scene/)).toBeVisible();
  await dialog.getByLabel("Time of day").fill("Dusk");
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"Dusk"'));
  await dialog.getByRole("button", { name: "Save scene" }).click();
  expect((await sent).postData()).toContain('"s":"s2"');
  await expect(page.getByText("Saved. 1 shot changed, so it needs approving again.")).toBeVisible();

  const moved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"sceneId","step"'));
  await page.getByRole("button", { name: "Move scene 2 earlier" }).click();
  expect((await moved).postData()).toContain('{"t":0,"s":-1}');
  expect([...missing]).toEqual([]);
});

test("the schedule lists shots in render order with what's left to spend, and downloads the edit decision list", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Schedule" }).click();
  await expect(page.getByText("0 of 3")).toBeVisible();
  await expect(page.getByRole("table", { name: "Production schedule" }).getByRole("row")).toHaveCount(4);
  await expect(page.getByRole("row", { name: /Shot 2: Street/ }).getByText("and waits for shot 1")).toBeVisible();
  await page.screenshot({ path: "test-results/schedule.png", fullPage: true });
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Edit decision list (.edl)" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Copper-bottle-launch.edl");
  const text = (await (await file.createReadStream()).toArray()).join("");
  expect(text).toContain("TITLE: Copper bottle launch");
  expect(text).toContain("002  AX002    AA/V  D    025 00:00:00:00 00:00:10:00 00:00:05:00 00:00:15:00");
  expect(text).toContain("* FROM CLIP NAME: MISSING - Shot 2");

  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"final"'));
  await page.getByRole("button", { name: /Render shot 1 · 720 credits/ }).click();
  expect((await sent).postData()).toContain('"s":"p1"');
});

test("a panel's scene, transition, audio and links are saved with it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Edit shot 3" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Music and sound").fill("Logo sting");
  await dialog.getByRole("checkbox", { name: /Shot 2: Street/ }).click();
  const saved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Logo sting"));
  await dialog.getByRole("button", { name: "Save panel" }).click();
  const body = (await saved).postData() ?? "";
  expect(body).toContain('"s":"s3"'); // its scene
  expect(body).toContain('"s":"fade"');
  expect(body).toMatch(/"depends_on".*"s":"p2"/);
});
