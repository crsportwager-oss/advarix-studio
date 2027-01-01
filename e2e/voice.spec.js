// Making a voice-over: script, voice, price by script length, and no image-only options.
import { P, T, expect, settle, test } from "./fixtures.js";

test("a voice-over asks for a script and a voice, and is priced by script length", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=create`);
  await settle(page);
  await expect(page.getByText("voice: Rachel")).toBeVisible();

  await page.getByRole("radio", { name: "Voice" }).click();
  await expect(page.getByRole("heading", { name: "Make a voice-over" })).toBeVisible();
  await expect(page.getByText("3 credits per 100 characters")).toBeVisible();
  // Image-only options aren't shown for voice.
  await expect(page.getByText("Reference images")).toHaveCount(0);
  await expect(page.getByText("Shows a real, identifiable person")).toHaveCount(0);
  await expect(page.getByText(/Use the .* brand style/)).toHaveCount(0);

  const script = "Meet the Golden Touch serum: light, fast-absorbing, and made for every skin tone. Glow that lasts from morning meetings to evening plans.";
  await page.getByLabel("Script (the words to be spoken)").fill(script);
  await expect(page.getByText(`2 × 100 characters · ${script.length}/2000`)).toBeVisible();
  await expect(page.getByRole("button", { name: /Get price/ })).toBeDisabled(); // no voice yet
  await page.getByRole("combobox", { name: "Voice" }).click();
  await page.getByRole("option", { name: /Rachel/ }).click();
  await expect(page.getByRole("button", { name: "Get price (up to 6 credits)" })).toBeEnabled();
  await page.screenshot({ path: "test-results/voice-create.png" });

  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("elevenlabs.voice"));
  await page.getByRole("button", { name: /Get price/ }).click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"v_rachel"');
});
