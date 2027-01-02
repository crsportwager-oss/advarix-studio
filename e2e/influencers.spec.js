// Virtual influencers (Section 24): disclosure on everything, consent, authorized products and claims, a calendar that never posts.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { P, T, expect, settle, test } from "./fixtures.js";

const axe = async (page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze()).violations.map((v) => `${v.id}: ${v.help}`);
const LABEL = "AI-generated: Nia Nova is a virtual influencer, not a real person.";

test("the Influencers page shows the rules, each influencer's products and its calendar", async ({ page, missing }) => {
  await page.goto(`/w/${T}/influencers`);
  await settle(page);
  await expect(page.getByRole("heading", { name: "Virtual influencers", level: 1 })).toBeVisible();
  await expect(page.getByText("Studio plans posts; it never posts them.", { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/can't be used without that person's recorded consent/)).toBeVisible();

  const nia = page.getByRole("listitem", { name: "Nia Nova", exact: true });
  await expect(nia.locator("p", { hasText: "Disclosure:" })).toHaveText(`Disclosure: ${LABEL}`);
  await expect(nia.getByText("Partner: Golden Touch Cosmetics")).toBeVisible();
  await expect(nia.getByText(/Authorized .* gt-authorization\.pdf · 1 approved claim/)).toBeVisible();
  const calendar = nia.getByRole("region", { name: "Nia Nova content calendar" });
  await expect(calendar.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await expect(calendar.getByRole("heading", { name: "February 2027" })).toBeVisible();

  // A product post with a fabricated endorsement can't be approved or exported.
  const draft = calendar.getByRole("listitem", { name: "Post 2027-01-16 on TikTok" });
  await expect(draft.getByText(/would be a fabricated endorsement/)).toBeVisible();
  await expect(draft.getByText(/^Ad · Paid partnership with Golden Touch Cosmetics\. AI-generated/)).toBeVisible();
  await expect(draft.getByRole("button", { name: "Approve" })).toBeDisabled();
  await expect(draft.getByRole("button", { name: "Export" })).toHaveCount(0);

  // An influencer whose real person withdrew consent can't make images.
  const kofi = page.getByRole("listitem", { name: "Kofi Bold", exact: true });
  await expect(kofi.getByText("Based on a real person")).toBeVisible();
  await expect(kofi.getByText("Kofi Boateng has withdrawn consent.")).toBeVisible();
  await expect(kofi.getByRole("link", { name: "Make images" })).toHaveCount(0);

  await page.screenshot({ path: "test-results/influencers.png", fullPage: true });
  expect(await axe(page)).toEqual([]);
  expect([...missing]).toEqual([]);

  const feb = calendar.getByRole("listitem", { name: "Post 2027-02-02 on Facebook" });
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes('"s":"post3"'));
  await feb.getByRole("button", { name: "Approve" }).click();
  expect((await sent).postData()).toContain('"s":"approved"');
  await expect(page.getByText("Approved. It's ready to post by hand.")).toBeVisible();
});

test("(acceptance) an exported post carries the AI disclosure in the image file and the caption", async ({ page }) => {
  await page.goto(`/w/${T}/influencers`);
  await settle(page);
  const post = page.getByRole("listitem", { name: "Post 2027-01-09 on Instagram" });
  const downloads = [];
  page.on("download", (d) => downloads.push(d));
  await post.getByRole("button", { name: "Export" }).click();
  await expect(page.getByText(/Exported, with the AI disclosure/)).toBeVisible();
  await expect.poll(() => downloads.length).toBe(2);
  const [image, caption] = downloads;
  expect(image.suggestedFilename()).toBe("market-disclosed.png");
  const bytes = readFileSync(await image.path());
  expect([...bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
  expect(bytes.toString("latin1")).toContain("digitalsourcetype/trainedAlgorithmicMedia");
  expect(bytes.toString("utf8")).toContain(LABEL);
  expect(caption.suggestedFilename()).toBe("Nia Nova-2027-01-09-caption.txt");
  expect(readFileSync(await caption.path(), "utf8")).toBe(`${LABEL}\n\nSaturday at Kensington Market.`);
});

test("planning a product post uses approved claims and flags first-person endorsements", async ({ page }) => {
  await page.goto(`/w/${T}/influencers`);
  await settle(page);
  await page.getByRole("listitem", { name: "Nia Nova", exact: true }).getByRole("button", { name: "Plan a post" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Product" }).click();
  await expect(dialog.getByRole("button", { name: "Save post" })).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Product" }).click();
  await page.getByRole("option", { name: "Shea Butter Bar" }).click();
  await dialog.getByRole("checkbox", { name: "Made with 100% cold-pressed shea butter." }).click();
  const caption = dialog.getByLabel("Caption");
  await caption.fill("My skin loves it. Made with 100% cold-pressed shea butter.");
  await expect(dialog.getByText(/"My skin" has the influencer claim personal experience/)).toBeVisible();
  await caption.fill("New at the Golden Touch stall. Made with 100% cold-pressed shea butter.");
  await expect(dialog.getByText(/personal experience/)).toHaveCount(0);
  await expect(dialog.getByText(/^Ad · Paid partnership with Golden Touch Cosmetics\. AI-generated: Nia Nova/)).toBeVisible();
  await dialog.getByRole("button", { name: "shea.png" }).click();
  expect(await axe(page)).toEqual([]);
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Golden Touch stall"));
  await dialog.getByRole("button", { name: "Save post" }).click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"s":"cl1"');
  expect(body).toContain('"s":"g2"');
});

test("the disclosure label can be reworded but not removed, and a partner's product needs written authorization", async ({ page }) => {
  await page.goto(`/w/${T}/influencers`);
  await settle(page);
  await page.getByRole("button", { name: "New influencer" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name or handle").fill("Zuri");
  await dialog.getByRole("combobox", { name: "Character" }).click();
  await page.getByRole("option", { name: "Kofi (real person)" }).click();
  await expect(dialog.getByText(/nothing can be made or approved without their active consent/)).toBeVisible();
  await dialog.getByRole("combobox", { name: "Character" }).click();
  await page.getByRole("option", { name: "Ama", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Project for its images" }).click();
  await page.getByRole("option", { name: "Spring launch" }).click();
  const save = dialog.getByRole("button", { name: "Save influencer" });
  await expect(save).toBeEnabled();
  await dialog.getByLabel("Disclosure label").fill("Just vibes");
  await expect(dialog.getByText(/must say plainly that the influencer is AI-generated or virtual/)).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Disclosure label").fill("Virtual creator · AI-generated");
  await expect(save).toBeEnabled();

  await dialog.getByRole("button", { name: "Add product" }).click();
  const product = dialog.getByRole("group", { name: "Product 1" });
  await product.getByLabel("Product", { exact: true }).fill("Kente Scarf");
  await product.getByRole("combobox", { name: "Brand kit for product 1" }).click();
  await page.getByRole("option", { name: "Golden Touch" }).click();
  await product.getByRole("combobox", { name: "Whose product 1" }).click();
  await page.getByRole("option", { name: "A partner's" }).click();
  await product.getByLabel(/^Owner/).fill("Kente Co.");
  await expect(product.getByText("Attach the owner's written authorization.")).toBeVisible();
  await expect(save).toBeDisabled();
  await product.getByLabel("Attach written authorization").setInputFiles({ name: "kente.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await expect(product.getByText("kente-authorization.pdf")).toBeVisible();
  await product.getByRole("checkbox", { name: /I confirm Kente Co\. has authorized this influencer to feature Kente Scarf/ }).click();
  expect(await axe(page)).toEqual([]);
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("Kente Scarf"));
  await save.click();
  const body = (await sent).postData() ?? "";
  expect(body).toContain('"s":"ev9"');
  expect(body).toContain('"s":"Virtual creator · AI-generated"');
});

test("Make images opens the influencer's project with its character chosen", async ({ page }) => {
  await page.goto(`/w/${T}/influencers`);
  await settle(page);
  await page.getByRole("listitem", { name: "Nia Nova", exact: true }).getByRole("link", { name: "Make images" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${T}/projects/${P}\\?tab=create&character=ch1`));
  await settle(page);
  await expect(page.getByRole("combobox", { name: "Character" })).toContainText("Ama");
});
