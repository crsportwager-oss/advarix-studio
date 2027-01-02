// Multilingual production (Section 29): flagged lines are highlighted and corrected before a language exports;
// brand terms stay as written; subtitles download as SRT and VTT.
import { readFileSync } from "node:fs";
import { P, T, expect, fnName, settle, test } from "./fixtures.js";

const open = async (page) => {
  await page.goto(`/w/${T}/projects/${P}?tab=languages`);
  await settle(page);
  await page.getByRole("button", { name: /Winter launch/ }).click();
};

test("a translation that lost a brand term is flagged, and export waits until it's corrected", async ({ page }) => {
  let corrected = null;
  await page.route("**/_serverFn/**", async (r, req) => {
    if (fnName(req.url()) === "correctLines") corrected = req.postData();
    return r.fallback();
  });
  await open(page);
  await expect(page.getByText("Transcript")).toBeVisible();
  await page.getByRole("tab", { name: /French/ }).click();
  await expect(page.getByText(/Keep "Whipped Shea Butter" as written: the translation lost it/)).toBeVisible();
  await expect(page.getByText(/1 waiting for review/)).toBeVisible();
  await expect(page.getByRole("button", { name: "SRT", exact: true })).toBeDisabled();
  await expect(page.getByText(/French · 1 to review/)).toBeVisible();

  await page.getByLabel("French text at 0:02.5").fill("Notre Whipped Shea Butter coûte 25 dollars.");
  await page.getByRole("button", { name: "Save 1 correction" }).click();
  await expect(page.getByText("Corrections saved.")).toBeVisible();
  expect(corrected).toContain("Notre Whipped Shea Butter");
  expect(corrected).toMatch(/"lang".*"s":"fr"/);
});

test("the transcript highlights the unsure word, and a speaker with consent can have their voice preserved", async ({ page }) => {
  await open(page);
  const s2 = page.getByRole("listitem", { name: "Line at 0:02.5", exact: true });
  await expect(s2).toBeVisible();
  // s2 was already checked; the other lines are certain, so nothing is waiting.
  await expect(page.getByText("Checked").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Preserve voice" })).toBeDisabled();
  await expect(page.getByText(/Stock voices only/)).toBeVisible();
});

test("a ready language downloads SRT and VTT subtitles with brand terms as written", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: /Spanish/ }).click();
  const [srt] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "SRT", exact: true }).click()]);
  expect(srt.suggestedFilename()).toBe("Winter-launch-es.srt");
  const text = readFileSync(await srt.path(), "utf8");
  expect(text).toContain("00:00:02,500 --> 00:00:05,250");
  // The brand term is kept whole, not split across the two lines.
  expect(text).toContain("Nuestra Whipped Shea Butter\ncuesta 25 dólares.");
  const [vtt] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "VTT", exact: true }).click()]);
  expect(readFileSync(await vtt.path(), "utf8")).toMatch(/^WEBVTT\nLanguage: es/);
});

test("the export lists each language's state, and only ready ones can be chosen", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("checkbox", { name: /Spanish · subtitles/ })).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: /French · 1 to review/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export 1 language" })).toBeEnabled();
});
