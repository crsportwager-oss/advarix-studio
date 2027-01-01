// Refund requests (legal framework, Phase 1): customers ask from the Credits page and follow the status;
// staff review, see the owner's 14-day rule worked out, and decide with a reason.
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

const axe = async (page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);

test("a billing member sees their requests and can ask for a refund", async ({ page }) => {
  await page.goto("/w/ws_demo/credits");
  await settle(page);
  const section = page.getByRole("region", { name: "Refunds" });
  await expect(section.getByRole("link", { name: "Refund and Cancellation Policy" })).toHaveAttribute("href", "/refund-policy");
  await expect(section.getByText("R-RDEMO01")).toBeVisible();
  await expect(section.getByText("Under review")).toBeVisible();
  await expect(section.getByText(/confirmed by the payment processor/)).toBeVisible();
  await section.getByRole("button", { name: "Request a refund" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What is it about?").click();
  await page.getByRole("option", { name: /Starter plan \(monthly\).*within 14 days/ }).click();
  await dialog.getByLabel("Reason").click();
  await page.getByRole("option", { name: "New plan, within 14 days" }).click();
  const send = dialog.getByRole("button", { name: "Send request" });
  await expect(send).toBeDisabled();
  await dialog.getByLabel("Details").fill("Signed up for the wrong workspace.");
  await axe(page);
  await page.screenshot({ path: "test-results/refund-request.png" });
  await send.click();
  await expect(dialog.getByText("Request received")).toBeVisible();
  await expect(dialog.getByText(/R-RNEW0001/)).toBeVisible();
  await expect(dialog.getByText(/5–10 business days/)).toBeVisible();
});

test("staff see the suggested refund and must give a reason to decide", async ({ page }) => {
  await page.goto("/admin/refunds?id=rr_demo_01");
  await settle(page);
  await expect(page.getByRole("heading", { name: /R-RDEMO01/ })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Suggested refund: $39.20");
  await expect(page.getByLabel(/Amount to refund/)).toHaveValue("39.20");
  await expect(page.getByText("Approving ends the plan now and removes its unused plan credits.")).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve and refund" });
  await expect(approve).toBeDisabled();
  await page.getByLabel("Reason (the customer sees this)").fill("Within 14 days; 1,000 credits used are deducted.");
  await expect(approve).toBeEnabled();
  await axe(page);
  await page.screenshot({ path: "test-results/refund-admin.png", fullPage: true });
  await approve.click();
  await expect(page.getByText(/Approved, waiting for the payment processor/).first()).toBeVisible();
});
