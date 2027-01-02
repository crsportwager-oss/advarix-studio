// Character identity (Section 23): characters with confirmed references, drift review, and use in the Create tab.
import AxeBuilder from "@axe-core/playwright";
import { P, T, expect, settle, test } from "./fixtures.js";

const axe = async (page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze()).violations.map((v) => `${v.id}: ${v.help}`);

test("the Characters page shows honest limits, characters and images waiting for review", async ({ page, missing }) => {
  await page.goto(`/w/${T}/characters`);
  await settle(page);
  await expect(page.getByRole("heading", { name: "Characters", level: 1 })).toBeVisible();
  await expect(page.getByText(/^Consistent characters, with honest limits/)).toBeVisible();
  await expect(page.getByText("Each identity check costs 2 credits.", { exact: false })).toBeVisible();
  const ama = page.getByRole("listitem", { name: "Ama" });
  await expect(ama.getByText("Ready")).toBeVisible();
  await expect(ama.getByText("2 of 2 references confirmed")).toBeVisible();
  const kofi = page.getByRole("listitem", { name: "Kofi" });
  await expect(kofi.getByText("Needs attention")).toBeVisible();
  await expect(kofi.getByText("Confirm you have the rights to use kofi.jpg for Kofi.")).toBeVisible();
  const card = page.getByRole("listitem", { name: "Review: Ama image" });
  await expect(card.getByText("Drift 45 / 30")).toBeVisible();
  await expect(card.getByText(/after 2 corrections/)).toBeVisible();
  await expect(card.getByText("Braids are shorter")).toBeVisible();
  await page.screenshot({ path: "test-results/characters.png", fullPage: true });
  expect(await axe(page)).toEqual([]);
  expect([...missing]).toEqual([]);

  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"ic1"'));
  await card.getByRole("button", { name: "Approve" }).click();
  expect((await sent).postData()).toContain('"s":"approved"');
  await expect(page.getByText("Approved.")).toBeVisible();

  await ama.getByRole("button", { name: "Identity history" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Drift 70 / 30 · correction", { exact: false }).or(dialog.getByText("Drift 70 / 30"))).toBeVisible();
  await expect(dialog.getByText("Replaced by a correction")).toBeVisible();
  await expect(dialog.getByText("Within the drift limit")).toBeVisible();
});

test("a new character needs the rights to each reference confirmed", async ({ page }) => {
  await page.goto(`/w/${T}/characters`);
  await settle(page);
  await page.getByRole("button", { name: "New character" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Nia");
  await dialog.getByLabel("Appearance").fill("Teenager with a short natural afro");
  await dialog.getByRole("button", { name: "new-photo.jpg" }).click();
  const save = dialog.getByRole("button", { name: "Save character" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /I confirm we have the rights to use new-photo\.jpg/ }).click();
  await expect(save).toBeEnabled();
  await dialog.getByRole("button", { name: "kofi.jpg" }).click();
  await expect(dialog.getByText(/No licence allowing commercial use is recorded for it/)).toBeVisible();
  await dialog.getByRole("button", { name: "kofi.jpg" }).click();
  expect(await axe(page)).toEqual([]);
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"Nia"'));
  await save.click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"s":"img9"');
  expect(body).toMatch(/"confirmRights"\].*\{"t":2,"s":2\}/);
});

test("the Create tab makes images with a character, pricing every correction and check up front", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=create`);
  await settle(page);
  await page.getByLabel("Describe what you want").fill("Ama holding the copper bottle at a Saturday market");
  await page.getByRole("combobox", { name: "Character" }).click();
  await page.getByRole("option", { name: "Kofi (needs attention)" }).click();
  await expect(page.getByText("Confirm you have the rights to use kofi.jpg for Kofi.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Get price/ })).toBeDisabled();

  await page.getByRole("combobox", { name: "Character" }).click();
  await page.getByRole("option", { name: "Ama", exact: true }).click();
  await expect(page.getByText(/This project: drift limit 30, up to 2 corrections per image/)).toBeVisible();
  // 1 image × (1 try + 2 corrections) × 5 credits, plus 3 checks × 2 credits.
  const price = page.getByRole("button", { name: "Get price (up to 21 credits)" });
  await expect(price).toBeEnabled();
  expect(await axe(page)).toEqual([]);
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Saturday market"));
  await price.click();
  expect((await sent).postData()).toContain('"s":"ch1"');

  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Change" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Drift limit/).fill("25");
  await dialog.getByLabel(/Corrections per image/).fill("1");
  const saved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"threshold","maxCorrections"'));
  await dialog.getByRole("button", { name: "Save" }).click();
  expect((await saved).postData()).toContain('{"t":0,"s":25}');
});
