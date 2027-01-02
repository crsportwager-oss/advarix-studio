// Scripts tab (Section 21): scenes and lines, locked lines, editing, a priced AI draft, and comparing versions.
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { P, T, expect, settle, test } from "./fixtures.js";

const open = async (page) => {
  await page.goto(`/w/${T}/projects/${P}?tab=scripts`);
  await settle(page);
  await page.getByRole("button", { name: /Copper bottle launch/ }).click();
  await expect(page.getByRole("heading", { name: "Copper bottle launch" })).toBeVisible();
};

test("a script shows its scenes and lines, spoken time, and which lines are locked", async ({ page, missing }) => {
  await open(page);
  await expect(page.getByRole("heading", { name: "Scene 1: Kitchen, morning" })).toBeVisible();
  await expect(page.getByText("Every sip keeps the Black dollar home.")).toBeVisible();
  await expect(page.getByText(/About 5 s spoken, aiming for 30 s/)).toBeVisible();
  await expect(page.getByText(/The AI tried to change a locked line\. It was kept exactly as approved\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Unlock this line" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Lock this line as approved" })).toHaveCount(3);
  await page.screenshot({ path: "test-results/script-view.png", fullPage: true });

  // Server function bodies are seroval-encoded: strings as "s":"…", true as {"t":2,"s":2}.
  const lock = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"l3"'));
  await page.getByRole("button", { name: "Lock this line as approved" }).nth(1).click();
  expect((await lock).postData()).toMatch(/"lineId","locked"\].*\{"t":2,"s":2\}/);

  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  expect([...missing]).toEqual([]);
});

test("the editor won't change a locked line, and saves other edits as a new version", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Edit" }).click();
  const lines = page.getByRole("textbox", { name: "Line" });
  await expect(lines).toHaveCount(4);
  await expect(lines.nth(1)).toHaveValue("Every sip keeps the Black dollar home.");
  await expect(lines.nth(1)).toBeDisabled();
  await lines.nth(2).fill("Where did you find that copper bottle?");
  const saved = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Where did you find that copper bottle?"));
  await page.getByRole("button", { name: "Save as new version" }).click();
  const sent = (await saved).postData();
  expect(sent).toMatch(/"baseVersion"/);
  expect(sent).toContain('"s":"Every sip keeps the Black dollar home."');
  await expect(page.getByText("Saved as version 3.")).toBeVisible();
});

test("a new script is priced per minute and approved before anything is written", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=scripts`);
  await settle(page);
  await page.getByRole("button", { name: "New script" }).click();
  await expect(page.getByRole("heading", { name: "Write a script" })).toBeVisible();
  await expect(page.getByText("4 credits per minute of script")).toBeVisible();
  const price = page.getByRole("button", { name: /Get price/ });
  await expect(price).toBeDisabled();
  await page.getByRole("radio", { name: "2 min" }).click();
  await expect(page.getByText("About 300 spoken words.")).toBeVisible();
  await expect(price).toHaveText("Get price (up to 8 credits)");
  await page.getByLabel("What it's about").fill("Launch of the Keep The Black Dollar Home copper bottle, 22 oz, $29 CAD, in seven colours.");
  await expect(price).toBeEnabled();
  await page.screenshot({ path: "test-results/script-new.png", fullPage: true });

  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"draft"'));
  await price.click();
  expect((await sent).postData()).toContain('{"t":0,"s":120}');
  const card = page.getByRole("region", { name: "Approve this job" });
  await expect(card).toContainText("Costs up to4 credits");
  await card.getByRole("button", { name: "Approve and write" }).click();
  await expect(page.getByText("Written. 4 credits used.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Copper bottle launch" })).toBeVisible();
});

test("comparing versions marks changed, added and removed lines", async ({ page }) => {
  // Version 1 had different opening wording and a line that version 2 dropped.
  await page.route("**/_serverFn/**", async (route) => {
    const url = route.request().url();
    const id = new URL(url).pathname.split("/_serverFn/")[1];
    const name = JSON.parse(Buffer.from(decodeURIComponent(id), "base64url").toString()).export.split("_createServerFn")[0];
    // The version number travels seroval-encoded: 1 is {"t":0,"s":1}.
    if (name !== "getScript" || !decodeURIComponent(url).includes('{"t":0,"s":1}')) return route.fallback();
    const result = JSON.parse(readFileSync(new URL("./fixtures/server-answers.json", import.meta.url), "utf8")).getScript;
    const scenes = structuredClone(result.version.scenes);
    scenes[0].lines[0].text = "A copper bottle sits on the counter.";
    scenes[1].lines.push({ id: "l5", kind: "narration", speaker: "", text: "Made to last." });
    return route.fulfill({ json: { result: { ...result, version: { ...result.versions[1], scenes } } } });
  });
  await open(page);
  await page.getByRole("button", { name: "Compare versions" }).click();
  await expect(page.getByText("1 changed · 0 added · 1 removed · 3 unchanged")).toBeVisible();
  await expect(page.getByText("A copper bottle sits on the counter.")).toBeVisible();
  await expect(page.getByText("Made to last.")).toBeVisible();
  await page.screenshot({ path: "test-results/script-compare.png", fullPage: true });
});
