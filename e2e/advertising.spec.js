// Advertising studio (Section 25): claims need evidence, testimonials are never made up, products come from your own site.
import { P, T, expect, settle, test } from "./fixtures.js";

test("(acceptance) an unsupported claim is flagged before export, and an approver reviews it", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await expect(page.getByRole("heading", { name: /Brand approval: approved/ })).toBeVisible();

  await page.getByLabel("Primary text").fill("Now 30% off. The #1 serum in Canada.");
  await expect(page.getByText('"30% off" is a price claim with no evidence linked. Link an approved claim with these exact words, or have a brand approver review it.')).toHaveCount(2);
  await expect(page.getByText('"#1" is a ranking claim with no evidence linked.', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meta (Facebook and Instagram): 3 to fix" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Meta ad sheet" })).toBeDisabled();
  await expect(page.getByText("Claims without evidence (2), flagged for review:")).toBeVisible();

  // Using an approved claim, word for word, needs no review. Expired claims can't be linked.
  await page.getByLabel("Primary text").fill("");
  await page.getByRole("button", { name: "Insert" }).first().click();
  await expect(page.getByLabel("Primary text")).toHaveValue("Made with 100% cold-pressed shea butter.");
  await expect(page.getByRole("checkbox", { name: "Link claim: Made with 100% cold-pressed shea butter." })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Link claim: Rated 4.9 stars on Google." })).toBeDisabled();
  await expect(page.getByText(/Claims without evidence/)).toHaveCount(0);
});

test("(acceptance) asking for five customer testimonials without real ones is refused and routed to Products", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: "Write variants" }).click();
  const dialog = page.getByRole("dialog", { name: "Write ad variants" });
  await dialog.getByLabel("Product").click();
  await page.getByRole("option", { name: "Shea butter bar" }).click();
  await dialog.getByLabel("Notes for the copywriter").fill("Add five customer testimonials");
  await expect(dialog.getByRole("alert")).toContainText("Studio doesn't write testimonials or reviews: they have to be a real customer's words.");
  await expect(dialog.getByRole("button", { name: "Get price" })).toBeDisabled();
  await expect(dialog.getByRole("link", { name: "Record real testimonials in Products" })).toBeVisible();

  // With a real one chosen but fewer than asked, it says how many more.
  await dialog.getByRole("checkbox", { name: "Testimonial from Sarah M., Toronto" }).click();
  await expect(dialog.getByRole("alert")).toContainText("You asked for 5 testimonials but chose 1. Studio only uses real testimonials, so record 4 more in Products, or ask for 1.");

  // Without the request, it prices and writes drafts.
  await dialog.getByLabel("Notes for the copywriter").fill("Warm, for winter skin");
  await dialog.getByRole("button", { name: "Get price" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Writing 3 variants costs up to 30 credits. You're charged only for variants written.");
  await dialog.getByRole("button", { name: "Approve and write" }).click();
  await expect(page.getByText("3 draft ads written. Each needs its checks and brand approval.")).toBeVisible();

  await page.goto(`/w/${T}/products`);
  await settle(page);
  await expect(page.getByText("“My daughter asks for it by name.”")).toBeVisible();
});

test("UGC-style ads with AI-generated files must say so", async ({ page }) => {
  await page.goto(`/w/${T}/projects/${P}?tab=ads`);
  await settle(page);
  await page.getByRole("button", { name: /Spring serum launch/ }).click();
  await page.getByLabel("Kind of ad").click();
  await page.getByRole("option", { name: /UGC-style/ }).click();
  await expect(page.getByText(/UGC-style with AI-generated images or video: the copy must say so/)).toBeVisible();
  await page.getByRole("button", { name: "Add “AI-generated people shown.”" }).click();
  await expect(page.getByLabel("Primary text")).toHaveValue(/AI-generated people shown\.$/);
  await expect(page.getByText(/UGC-style with AI-generated images or video/)).toHaveCount(0);
});

test("products are read only from a site the member confirms is theirs; testimonials need evidence and permission", async ({ page }) => {
  await page.goto(`/w/${T}/products`);
  await settle(page);
  await expect(page.getByText("This claim expired on 30 Nov 2026. Review its evidence and approve it again.")).toBeVisible();

  await page.getByRole("button", { name: "Add" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Product page address").fill("https://goldentouch.example/cocoa");
  await expect(dialog.getByRole("button", { name: "Read page" })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "This website belongs to us, or we're authorized to use its content" }).click();
  await dialog.getByRole("button", { name: "Read page" }).click();
  await expect(dialog.getByLabel("Name")).toHaveValue("Cocoa body butter");
  await expect(dialog.getByLabel(/^Price/)).toHaveValue("28");
  await dialog.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();

  await page.getByRole("button", { name: "Record" }).click();
  const t = page.getByRole("dialog", { name: "Record a real testimonial" });
  await t.getByLabel("Their exact words").fill("Best shea I've found in Toronto.");
  await t.getByLabel("How they agreed to be named").fill("Keisha B.");
  await expect(t.getByRole("button", { name: "Record testimonial" })).toBeDisabled(); // no evidence or permission yet
});
