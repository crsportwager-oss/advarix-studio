// Erases workspaces whose 7-day undo window has ended. Runs from the 15-minute tick; resumable: a large
// workspace is erased over several runs (it stays "deleting" until everything is gone).
// Logs counts only, never names, emails or content.
import { secrets } from "base44:runtime";
import { ledger } from "@/lib/ledger.server";
import { ERASED_NAME, ERASE_ENTITIES, KEEP_STRIPPED, WORKSPACE_CLEAR } from "@/lib/workspace-deletion";

const PAGE = 100;

const ID = /^[A-Za-z0-9_-]{6,64}$/;

export async function runWorkspaceErasure({ entities, ledgerApi = ledger, ledgerOn = Boolean(secrets.get("LEDGER_URL") && secrets.get("LEDGER_SHARED_SECRET")), now = new Date(), maxWorkspaces = 5 }) {
  const summary = { erased: 0, deleted: 0, stripped: 0, waiting: 0, unfinished: 0 };
  const due = (await entities.Workspace.filter({ status: "deleting" }, "deletion_due_at", 20))
    .filter((w) => w.deletion_due_at && Date.parse(w.deletion_due_at) <= now.getTime());
  for (const ws of due.slice(0, maxWorkspaces)) {
    // deleteMany removes every match: never run it without a real workspace id in the query.
    if (typeof ws.id !== "string" || !ID.test(ws.id)) { summary.unfinished += 1; continue; }
    // The ledger first: if it can't erase yet (a job still holding credits, or it's down), try next run.
    if (ledgerOn) {
      try {
        await ledgerApi.eraseTenant(ws.id);
      } catch (error) {
        console.error("workspace erasure waiting for ledger", String(error?.code ?? error?.message ?? "").slice(0, 80));
        summary.waiting += 1;
        continue;
      }
    }
    try {
      for (const name of ERASE_ENTITIES) {
        const r = await entities[name].deleteMany({ tenant_id: ws.id });
        summary.deleted += Number(r?.deleted ?? r?.count ?? 0);
      }
      // Not a transaction: confirm nothing is left before calling the workspace erased.
      for (const name of ERASE_ENTITIES) {
        if ((await entities[name].filter({ tenant_id: ws.id }, "created_date", 1)).length) throw new Error(`${name} not empty`);
      }
      for (const [name, fields] of Object.entries(KEEP_STRIPPED)) {
        for (let skip = 0; ; skip += PAGE) {
          const page = await entities[name].filter({ tenant_id: ws.id }, "created_date", PAGE, skip);
          for (const r of page) {
            if (fields.some((f) => r[f] != null && r[f] !== "")) {
              await entities[name].update(r.id, Object.fromEntries(fields.map((f) => [f, null])));
              summary.stripped += 1;
            }
          }
          if (page.length < PAGE) break;
        }
      }
      // Support requests belong to the people who sent them; only the workspace's name is removed.
      for (const r of await entities.SupportRequest.filter({ workspace_id: ws.id }, "created_date", 200)) {
        if (r.workspace_name) await entities.SupportRequest.update(r.id, { workspace_name: null });
      }
      await entities.Workspace.update(ws.id, { status: "erased", name: ERASED_NAME, erased_at: now.toISOString(), ...Object.fromEntries(WORKSPACE_CLEAR.map((f) => [f, null])) });
      summary.erased += 1;
    } catch (error) {
      console.error("workspace erasure unfinished", String(error?.message ?? "").slice(0, 80));
      summary.unfinished += 1; // stays "deleting"; the next run carries on
    }
  }
  if (due.length > maxWorkspaces) summary.unfinished += due.length - maxWorkspaces;
  return summary;
}
