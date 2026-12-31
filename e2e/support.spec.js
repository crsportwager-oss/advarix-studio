// Customer support: asking, reading the answer, and answering from the admin inbox.
import { expect, settle, test } from "./fixtures.js";

test("a customer can ask for help and read the answer", async ({ page }) => {
  await page.goto("/help");
  await settle(page);
  const send = page.getByRole("button", { name: "Send request" });
  await expect(send).toBeDisabled();
  await page.getByRole("combobox", { name: "What's it about?" }).click();
  await page.getByRole("option", { name: "Billing and credits" }).click();
  await page.getByLabel("Summary").fill("Invoice for December");
  await page.getByLabel("Details").fill("Please send an invoice for our December plan.");
  await expect(send).toBeEnabled();
  // The answered request is open, showing support's reply.
  await expect(page.getByText("the credits are in your workspace now")).toBeVisible();
  await page.screenshot({ path: "test-results/support-help.png", fullPage: true });
  await send.click();
  await expect(page.getByText("Sent. We'll reply by email and here.")).toBeVisible();
});

test("an admin answers from the support inbox", async ({ page }) => {
  await page.goto("/admin/support");
  await settle(page);
  await page.getByRole("button", { name: /Review link shows a blank page/ }).click();
  await expect(page.getByText("opens a blank page on their iPad")).toBeVisible();
  const reply = page.getByRole("button", { name: "Send reply" });
  await expect(reply).toBeDisabled();
  await page.getByLabel("Reply").fill("Thanks Kofi, we've fixed it. Please ask them to reload.");
  await page.screenshot({ path: "test-results/support-inbox.png" });
  await reply.click();
  await expect(page.getByText("Reply sent and emailed")).toBeVisible();
});

test("guides can be searched and read, with a way to ask for more help", async ({ page }) => {
  await page.goto("/help");
  await settle(page);
  await page.getByRole("searchbox", { name: "Search the guides" }).fill("password client");
  await expect(page.getByRole("status").filter({ hasText: "guide" })).toHaveText("1 guide found");
  await page.getByRole("link", { name: /Sharing work with clients/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sharing work with clients for review" })).toBeVisible();
  await expect(page.getByText(/after 10 wrong passwords in a row the link locks for 15 minutes/)).toBeVisible();
  await page.screenshot({ path: "test-results/help-article.png", fullPage: true });
  await page.getByRole("link", { name: "Ask for help" }).click();
  await expect(page).toHaveURL(/\/help$/);
});
