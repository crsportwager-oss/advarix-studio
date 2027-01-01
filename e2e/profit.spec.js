// Pricing v2.1 phase 4: the profit report, its alerts, pausing a model that's losing money, and the
// alert settings (Sections 27, 28).
import AxeBuilder from "@axe-core/playwright";
import { expect, settle, test } from "./fixtures.js";

const sent = (page) => {
  const bodies = [];
  page.on("request", (r) => { if (r.url().includes("_serverFn") && r.method() === "POST") bodies.push(r.postData() ?? ""); });
  return bodies;
};

test("staff see revenue, costs, margins and alerts, and can pause a model that's losing money", async ({ page }) => {
  const bodies = sent(page);
  await page.goto("/admin/profit");
  await settle(page);
  await expect(page.getByRole("heading", { name: "Profit report" })).toBeVisible();
  await expect(page.getByText("Gross margin is 43%, below the 60% target.")).toBeVisible();
  await expect(page.getByText(/Video earns a 20% margin/)).toBeVisible();
  await expect(page.getByText("Monthly recurring revenue")).toBeVisible();
  await expect(page.getByText("$69.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Costs and margins by workspace" }).getByRole("cell", { name: "Golden Touch Cosmetics" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Unusable file" })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await page.screenshot({ path: "test-results/profit-report.png", fullPage: true });

  const videoRow = page.getByRole("row").filter({ has: page.getByText("Video", { exact: true }) });
  await videoRow.getByRole("button", { name: "Pause" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/New jobs with this model are refused at once/)).toBeVisible();
  await expect(dialog).toHaveCSS("opacity", "1");
  await page.screenshot({ path: "test-results/profit-pause.png" });
  await dialog.getByRole("button", { name: "Pause model" }).click();
  await expect(page.getByText("Video paused")).toBeVisible();
  expect(bodies.some((b) => b.includes("runway.video") && b.includes("paused"))).toBe(true);
});

test("staff set the alert thresholds and running costs", async ({ page }) => {
  const bodies = sent(page);
  await page.goto("/admin/profit");
  await settle(page);
  await page.getByRole("button", { name: "Alert settings" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Alert when a margin is below (%)").fill("55");
  await dialog.getByLabel("Running costs per month (US$)").fill("40");
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Alert settings saved")).toBeVisible();
  expect(bodies.some((b) => b.includes("0.55") && b.includes("40"))).toBe(true);
});

test("switching the period asks for that period", async ({ page }) => {
  const bodies = [];
  page.on("request", (r) => { if (r.url().includes("_serverFn")) bodies.push(r.url() + (r.postData() ?? "")); });
  await page.goto("/admin/profit");
  await settle(page);
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => bodies.some((b) => decodeURIComponent(b).includes("7d"))).toBe(true);
});
