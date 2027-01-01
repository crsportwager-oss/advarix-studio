// Server-only: writes a TaxRecord for every sale and refund not yet recorded (legal framework, Phase 2).
// Records are written once and never changed, so they show what was known when each was made.
import { readAll } from "@/lib/entity-pages.server";
import { buildTaxRecords } from "@/lib/tax";

const MAX = 5000;
const PER_RUN = 200;

export async function runTaxRecords({ entities }) {
  const [packs, subs, refunds, regs, existing] = await Promise.all([
    readAll(entities.CreditPurchase, {}, "created_date", MAX),
    readAll(entities.Subscription, {}, "created_date", MAX),
    readAll(entities.RefundRequest, { status: "refunded" }, "created_date", MAX),
    readAll(entities.TaxRegistration, {}, "created_date", 500),
    readAll(entities.TaxRecord, {}, "created_date", MAX * 4),
  ]);
  const have = new Set(existing.items.map((r) => r.key));
  const missing = buildTaxRecords({ packs: packs.items, subs: subs.items, refunds: refunds.items, regs: regs.items }).filter((r) => !have.has(r.key));
  let created = 0;
  for (const r of missing.slice(0, PER_RUN)) {
    await entities.TaxRecord.create(r);
    created += 1;
  }
  return { created, waiting: Math.max(0, missing.length - created), total: existing.items.length + created, truncated: packs.more || subs.more || existing.more };
}
