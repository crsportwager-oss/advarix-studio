// Viral content engine (Section 26): variants with hypotheses, results from your own analytics, no promises of reach.
import { P, T, expect, settle, test } from "./fixtures.js";

const open = async (page) => {
  await page.goto(`/w/${T}/projects/${P}?tab=shorts`);
  await settle(page);
  await page.getByRole("button", { name: /Shea bar, winter hands/ }).click();
};

test("each variant shows its hypothesis and how its results went", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=shorts`);
  await settle(page);
  await expect(page.getByText("Question hooks: +20% 3-s retention against the rest of their test, across 2 variants in 2 of your tests.")).toBeVisible();
  await expect(page.getByText("Results vary from post to post. These are patterns in your own results, not promises about reach.")).toBeVisible();
  await expect(page.getByText(/2,200 views imported · code K7Q2/)).toBeVisible();

  await page.getByRole("button", { name: /Shea bar, winter hands/ }).click();
  const q = page.getByRole("listitem", { name: "Question hook (K7Q2-A)" });
  await expect(q.getByText("A question hook will raise 3-second retention. Why: It opens a loop viewers want closed")).toBeVisible();
  await expect(q.getByRole("status")).toHaveText("Results support the hypothesis · 3-s retention 62% (+29% against the control) · 1,200 views");
  await expect(page.getByRole("listitem", { name: "Result first (K7Q2-B)" }).getByRole("status")).toContainText("Control");

  // A variant without a hypothesis can't be exported or storyboarded.
  const draft = page.getByRole("listitem", { name: "Story draft (K7Q2-C)" });
  await expect(draft.getByText("not stated yet")).toBeVisible();
  await expect(draft.getByText(/^State the hypothesis/)).toBeVisible();
  await expect(draft.getByRole("button", { name: "Captions and plan" })).toBeDisabled();
  await expect(draft.getByRole("button", { name: "Make storyboard" })).toBeDisabled();

  const files = [];
  page.on("download", (dl) => files.push(dl.suggestedFilename()));
  await q.getByRole("button", { name: "Captions and plan" }).click();
  await expect(page.getByText("Captions and plan downloaded for K7Q2-A")).toBeVisible();
  await expect.poll(() => files.sort()).toEqual(["Shea-bar-winter-hands-K7Q2-A-captions.srt", "Shea-bar-winter-hands-K7Q2-A-plan.txt"]);
  await q.getByRole("button", { name: "Make storyboard" }).click();
  await expect(page.getByText("Vertical storyboard made with 2 panels")).toBeVisible();
});

test("a hypothesis is written as one sentence, and promises of reach are refused", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add variant" }).click();
  const dialog = page.getByRole("dialog", { name: "New variant" });
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await dialog.getByLabel("Kind of hook").click();
  await expect(page.getByRole("option", { name: "Question · +20% 3-s retention in 2 of your tests" })).toBeVisible();
  await page.getByRole("option", { name: /^Story/ }).click();
  await dialog.getByLabel("What viewers see or hear first").fill("I almost closed the stall last winter");
  await dialog.getByLabel("What's different").fill("A story hook");
  await dialog.getByLabel("This number").click();
  await page.getByRole("option", { name: "completion rate" }).click();
  await expect(dialog.getByText("Reads: A story hook will raise completion rate.")).toBeVisible();

  await dialog.getByRole("button", { name: "Add caption" }).click();
  await dialog.getByLabel("Caption 1 text").fill("Guaranteed to go viral");
  await expect(dialog.getByText('"Guaranteed to go viral" promises reach. No one can promise that, so Studio won\'t export it. Say what the video offers instead.')).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save variant" })).toBeDisabled();
  await dialog.getByLabel("Caption 1 text").fill("Made in Toronto");
  await dialog.getByRole("button", { name: "Save variant" }).click();
  await expect(page.getByText("Variant saved")).toBeVisible();

  await page.getByRole("button", { name: "Write variants" }).click();
  const w = page.getByRole("dialog", { name: "Write variants" });
  await w.getByLabel("Notes (optional)").fill("Make sure it will go viral");
  await expect(w.getByRole("alert")).toContainText("asks for a promise about reach");
  await expect(w.getByRole("button", { name: "Get price" })).toBeDisabled();
  await w.getByLabel("Notes (optional)").fill("Try a story hook");
  await w.getByRole("button", { name: "Get price" }).click();
  await expect(w.getByRole("status")).toHaveText("Writing 2 variants costs up to 20 credits. You're charged only for variants added.");
  await w.getByRole("button", { name: "Approve and write" }).click();
  await expect(page.getByText("2 variants added, each with its hypothesis. Check them before exporting.")).toBeVisible();
});

test("results are imported only from your own analytics, linked to variants", async ({ page }) => {
  await open(page);
  await expect(page.getByText(/tiktok-analytics\.csv · TikTok · 2 rows, 2,200 views/)).toBeVisible();
  await page.getByRole("button", { name: "Import analytics file" }).click();
  const dialog = page.getByRole("dialog", { name: "Import an analytics file" });
  await dialog.getByLabel("These results are for").click();
  await page.getByRole("option", { name: "Several: use the file's Variant column" }).click();
  await dialog.getByLabel("CSV file").setInputFiles({ name: "tiktok.csv", mimeType: "text/csv", buffer: Buffer.from("Variant,Video views,3-second retention\nK7Q2-A,900,55%\nK7Q2-B,800,50%\nZ9,1,1%\n") });
  await expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("confirmAuthorized"));
  await dialog.getByRole("checkbox", { name: "These results are from an account we own or manage, exported from the platform's own analytics" }).click();
  await dialog.getByRole("button", { name: "Import" }).click();
  expect((await sent).postData()).toContain("K7Q2-A,900,55%");
  await expect(dialog.getByRole("status")).toContainText("2 rows linked to variants.");
  await expect(dialog.getByText('Row 4: no variant with the code "Z9".')).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Enter numbers" }).click();
  const e = page.getByRole("dialog", { name: "Enter results" });
  await e.getByLabel("Views").fill("1500");
  await e.getByLabel("3-second retention (%)").fill("58");
  await expect(e.getByRole("button", { name: "Save results" })).toBeDisabled();
  await e.getByRole("checkbox", { name: /copied from the platform's own analytics/ }).click();
  await e.getByRole("button", { name: "Save results" }).click();
  await expect(page.getByText("Results saved")).toBeVisible();
});
