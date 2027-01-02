// Audio studio (Section 27): multi-track mixes with a rights record per track, exported as the full mix
// and stems in WAV and MP3, normalized to the chosen channel's loudness target.
import { readFileSync } from "node:fs";
import { encodeWav, parseWav, readZip } from "../src/lib/audio-files.js";
import { P, T, expect, fnName, settle, test } from "./fixtures.js";

const sine = (f, amp, seconds) => Float32Array.from({ length: seconds * 48_000 }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / 48_000));
const FILES = { "narr.wav": encodeWav([sine(220, 0.3, 2)], 48_000, { bits: 16 }), "bed.wav": encodeWav([sine(110, 0.2, 3), sine(165, 0.2, 3)], 48_000, { bits: 16 }) };

const open = async (page, title) => {
  await page.route("**/e2e-audio/*", (r, req) => r.fulfill({ body: Buffer.from(FILES[req.url().split("/").pop()]), contentType: "audio/wav" }));
  await page.goto(`/w/${T}/projects/${P}?tab=audio`);
  await settle(page);
  if (title) await page.getByRole("button", { name: new RegExp(title) }).click();
};

test("each track shows its source, provider, licence and consent; a voice recording without consent blocks the export", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("button", { name: /Winter shea spot/ }).getByText("Rights OK")).toBeVisible();
  await expect(page.getByRole("button", { name: /Market interview cut/ }).getByText("1 rights to fix")).toBeVisible();

  await page.getByRole("button", { name: /Market interview cut/ }).click();
  const ada = page.getByRole("article", { name: "Ada at the stall" });
  await expect(ada.getByText("Rights needed")).toBeVisible();
  await expect(ada.getByText(/Link their voice consent/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export mix and stems" })).toBeDisabled();

  // Linking Ada's voice consent clears it.
  await ada.getByLabel("Voice consent of the person speaking").click();
  await page.getByRole("option", { name: "Ada Obi · voice" }).click();
  await expect(ada.getByText("Rights OK")).toBeVisible();
  await expect(ada.getByText("Ada Obi · active")).toBeVisible();
  await expect(ada.getByText("owned, commercial use")).toBeVisible();
});

test("a multi-track mix exports the full mix and stems as WAV and MP3, with each track's rights record", async ({ page }) => {
  await open(page, "Winter shea spot");
  const narr = page.getByRole("article", { name: "Narration" });
  await expect(narr.getByText("ElevenLabs API, voice Rachel")).toBeVisible();
  await expect(narr.getByText("Provider's terms")).toBeVisible();
  await expect(page.getByRole("article", { name: "Music bed" }).getByText(/royalty_free, commercial use · credit: Music by Kofi Beats/)).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export mix and stems" }).click();
  const dl = await download;
  expect(dl.suggestedFilename()).toBe("Winter-shea-spot-audio.zip");
  await expect(page.getByText(/Exported at -14 LUFS, true peak -?\d/)).toBeVisible();

  const files = readZip(new Uint8Array(readFileSync(await dl.path())));
  expect(files.map((f) => f.name)).toEqual([
    "Winter-shea-spot-mix.wav", "Winter-shea-spot-mix.mp3", "stems/01-Narration.wav", "stems/01-Narration.mp3", "stems/02-Music-bed.wav", "stems/02-Music-bed.mp3", "rights.json", "CREDITS.txt",
  ]);
  const mix = parseWav(files[0].data);
  expect([mix.sampleRate, mix.bits, mix.channels[0].length]).toEqual([48_000, 24, 3 * 48_000]);
  expect(mix.info.ICOP).toBe("Music by Kofi Beats");
  const stems = [files[2], files[4]].map((f) => parseWav(f.data).channels);
  let err = 0;
  for (let i = 0; i < mix.channels[0].length; i += 7) err = Math.max(err, Math.abs(stems[0][0][i] + stems[1][0][i] - mix.channels[0][i]));
  expect(err).toBeLessThan(1e-5);
  expect(new TextDecoder().decode(files[1].data.subarray(0, 3))).toBe("ID3");
  const rights = JSON.parse(new TextDecoder().decode(files[6].data));
  expect(rights.tracks.map((t) => [t.name, t.rights.source, t.rights.provider, t.rights.licence?.id ?? null])).toEqual([["Narration", "generated", "ElevenLabs API", null], ["Music bed", "upload", null, "lic_bed"]]);
});

test("the export is refused by the server when rights changed since the page loaded", async ({ page }) => {
  await page.route("**/_serverFn/**", (r, req) => (fnName(req.url()) !== "prepareAudioExport" ? r.fallback() : r.fulfill({ status: 422, json: { error: { message: "Fix these first: Music bed: The licence for this asset has expired." } } })));
  await open(page, "Winter shea spot");
  await page.getByRole("button", { name: "Export mix and stems" }).click();
  await expect(page.getByText(/licence for this asset has expired/)).toBeVisible();
});

test("admins set each channel's loudness target", async ({ page }) => {
  await page.goto("/admin/loudness");
  await settle(page);
  const podcast = page.getByRole("region", { name: "Podcasts (Apple Podcasts)" });
  await expect(podcast.getByText(/Edited · built-in -16 LUFS/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Broadcast, Europe (EBU R 128)" }).getByLabel("Loudness (LUFS)")).toHaveValue("-23");
  await podcast.getByLabel("Loudness (LUFS)").fill("-18");
  await podcast.getByRole("button", { name: "Save target" }).click();
  await expect(page.getByText("Podcasts (Apple Podcasts): saved. Exports use it now.")).toBeVisible();
});
