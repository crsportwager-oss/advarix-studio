// Music studio (Section 28): original music with a licence record per track; copying songs or imitating a
// named artist's voice is refused.
import { readFileSync } from "node:fs";
import { P, T, expect, fnName, settle, test } from "./fixtures.js";

const open = async (page) => {
  await page.goto(`/w/${T}/projects/${P}?tab=music`);
  await settle(page);
};

test("a request for a named artist's voice is blocked as it's typed, and the price can't be asked for", async ({ page }) => {
  const asked = [];
  page.on("request", (r) => { if (r.url().includes("/_serverFn/")) asked.push(fnName(r.url())); });
  await open(page);
  const describe = page.getByLabel("Describe the sound");
  await describe.fill("A jingle in Drake's voice over amapiano drums");
  await expect(page.getByText(/can't make music in Drake's voice/)).toBeVisible();
  await expect(page.getByRole("button", { name: "See the price" })).toBeDisabled();

  await describe.fill("A cover of Happy Birthday for our anniversary");
  await expect(page.getByText(/can't copy or recreate a specific song \(Happy Birthday\)/)).toBeVisible();
  await expect(page.getByRole("button", { name: "See the price" })).toBeDisabled();
  expect(asked).not.toContain("estimateMusic");
});

test("a track is made from the controls, and its licence record downloads", async ({ page }) => {
  let sent = null;
  await page.route("**/_serverFn/**", async (r, req) => {
    if (fnName(req.url()) === "estimateMusic") sent = req.postData();
    return r.fallback();
  });
  await open(page);
  await page.getByLabel("Name").fill("Winter launch");
  await page.getByRole("button", { name: "festive" }).click();
  await page.getByRole("button", { name: "kora" }).click();
  await page.getByLabel("Length (s)").fill("30");
  await page.getByLabel("Describe the sound").fill("Warm West African highlife, building to a big finish");
  await page.getByRole("button", { name: "See the price" }).click();
  await expect(page.getByText(/Up to 120 credits for 30 seconds/)).toBeVisible();
  expect(sent).toContain("kora");
  expect(sent).toContain("festive");
  await page.getByRole("button", { name: "Approve and make it" }).click();
  await expect(page.getByText(/"Winter launch" is ready, with its licence record/)).toBeVisible();

  const track = page.getByRole("listitem", { name: "Golden Touch sting.mp3" });
  await expect(track.getByText("Licence · commercial use")).toBeVisible();
  const files = [];
  page.on("download", async (dl) => files.push({ name: dl.suggestedFilename(), body: readFileSync(await dl.path(), "utf8") }));
  await track.getByRole("button", { name: "Licence record" }).click();
  await expect(page.getByText("Licence record downloaded for Golden Touch sting.mp3.")).toBeVisible();
  await expect.poll(() => files.map((f) => f.name).sort()).toEqual(["Golden-Touch-sting-licence.json", "Golden-Touch-sting-licence.txt"]);
  expect(files.find((f) => f.name.endsWith(".txt")).body).toContain("Licence lic_m1: Eleven Music: Golden Touch sting");
  expect(JSON.parse(files.find((f) => f.name.endsWith(".json")).body).track.sha256).toBe("ab".repeat(32));
});

test("sung vocals need the member's own, confirmed lyrics", async ({ page }) => {
  await open(page);
  await page.getByLabel("Describe the sound").fill("Bright pop jingle");
  await page.getByRole("switch", { name: "Sung vocals" }).click();
  await expect(page.getByText("Add the lyrics to be sung, or switch vocals off.")).toBeVisible();
  await page.getByLabel("Lyrics", { exact: true }).fill("Golden Touch, glow so much");
  await expect(page.getByText("Confirm that you wrote these lyrics or have the rights to use them.")).toBeVisible();
  await page.getByRole("checkbox", { name: /I wrote these lyrics/ }).click();
  await expect(page.getByRole("button", { name: "See the price" })).toBeEnabled();
});

test("until an administrator confirms the terms, music is off", async ({ page }) => {
  await page.route("**/_serverFn/**", (r, req) => (fnName(req.url()) !== "getMusic" ? r.fallback() : r.fulfill({ json: { result: { tracks: [], status: { configured: true, creditsPerSecond: 4, termsConfirmed: false, available: false }, terms: null, canEdit: true } } })));
  await open(page);
  await expect(page.getByRole("status").filter({ hasText: "confirm the music provider's commercial terms" })).toBeVisible();
  await expect(page.getByRole("button", { name: "See the price" })).toBeDisabled();

  await page.goto("/admin/music-terms");
  await settle(page);
  await expect(page.getByText("Not confirmed: music is off")).toBeVisible();
  await page.getByLabel("ElevenLabs plan").fill("Pro");
  await page.getByRole("checkbox", { name: "Advertising and paid ads" }).click();
  const confirm = page.getByRole("button", { name: "Confirm music terms" });
  await expect(confirm).toBeDisabled();
  await page.getByRole("checkbox", { name: /I checked the provider's current music terms/ }).click();
  await confirm.click();
  await expect(page.getByText("Music terms confirmed. Music can be made once it has a price.")).toBeVisible();
});
