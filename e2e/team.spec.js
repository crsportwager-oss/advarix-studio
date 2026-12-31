// The team page: an expired invitation is shown as expired and can be sent again.
import { P, T, expect, settle, test } from "./fixtures.js";

test("an expired invitation says so and can be sent again", async ({ page }) => {
  await page.goto(`/w/${T}/team`);
  await settle(page);
  const row = page.getByRole("row", { name: /stylist@example.com/ });
  await expect(row.getByText(/Invitation expired/)).toBeVisible();
  await expect(page.getByRole("row", { name: /client@example.com/ }).getByText(/Invited · expires/)).toBeVisible();
  await expect(page.getByRole("row", { name: /client@example.com/ }).getByRole("button", { name: /invite again/i })).toHaveCount(0);
  await page.screenshot({ path: "test-results/team-expired-invite.png" });
  const sent = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("stylist@example.com"));
  await row.getByRole("button", { name: "Invite again stylist@example.com" }).click();
  await sent;
  await expect(page.getByText(/stylist@example.com/).last()).toBeVisible();
});

test("removing someone with open tasks says so, and their tasks are marked", async ({ page }) => {
  await page.goto(`/w/${T}/team`);
  await settle(page);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("row", { name: /designer@example.com/ }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Removed. They still have 2 open tasks")).toBeVisible();

  await page.goto(`/w/${T}/projects/${P}?tab=tasks`);
  await settle(page);
  await expect(page.getByText("marco@example.com (left the workspace)")).toBeVisible();
  await page.screenshot({ path: "test-results/task-assignee-left.png" });
});
