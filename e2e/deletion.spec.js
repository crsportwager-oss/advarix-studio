// Deleting a workspace: the warning, the typed confirmation, and the restore card.
import { T, expect, settle, test } from "./fixtures.js";

test("deleting needs the exact name and warns that unused credits are lost", async ({ page }) => {
  await page.goto(`/w/${T}/settings`);
  await settle(page);
  await page.getByRole("button", { name: /delete workspace/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("2,240 unused credits");
  const confirm = dialog.getByRole("button", { name: "Delete workspace" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/to confirm/).fill("golden touch cosmetics");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/to confirm/).fill("Golden Touch Cosmetics");
  await expect(confirm).toBeEnabled();
  await page.screenshot({ path: "test-results/deletion-dialog.png" });
  await confirm.click();
  await expect(page).toHaveURL(/\/workspaces$/);
});

test("a workspace in its undo period is locked and owners can restore it", async ({ page }) => {
  await page.goto("/workspaces");
  await settle(page);
  await expect(page.getByText("Spring pop-up")).toBeVisible();
  await expect(page.getByText(/Erased on .* left/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Spring pop-up/ })).toHaveCount(0);
  await page.screenshot({ path: "test-results/deletion-restore.png" });
  await page.getByRole("button", { name: "Restore Spring pop-up" }).click();
  await expect(page.getByText("Spring pop-up is restored.")).toBeVisible();
});

test("deleting your account needs your exact email, then signs you out", async ({ page }) => {
  await page.goto("/account");
  await settle(page);
  await page.getByRole("button", { name: /delete my account/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("leave 2 workspaces");
  const confirm = dialog.getByRole("button", { name: "Delete my account" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/to confirm/).fill("owner@example");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/to confirm/).fill("Owner@Example.com");
  await expect(confirm).toBeEnabled();
  await page.screenshot({ path: "test-results/account-delete-dialog.png" });
  await confirm.click();
  await expect(page.getByRole("dialog")).toContainText("Your account is deleted");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});
