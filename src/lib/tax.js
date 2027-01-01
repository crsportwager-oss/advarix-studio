// Tax records (legal framework, Phase 2). Pure, tested directly (services/ledger/test/tax.test.ts).
// Owner's decision (2027-01-01): records now, collection later. Base44's Stripe checkout can't add a tax
// amount, so Studio collects no tax; every sale and refund is recorded so an accountant can work out where
// registration is needed. Nothing here is tax advice, and no registration is assumed.
import { addMonths } from "@/lib/subscriptions";

export const SELLER = {
  name: "Advarix Technologies Inc.",
  address: "8 The Green, STE R, Dover, Delaware 19901, USA",
  incorporated_in: "Delaware, USA",
};

/** Shown next to every price before payment. True as long as checkout can't add tax. */
export const TAX_DISCLOSURE = "No sales tax is added at checkout: the price shown is the total you pay.";
export const NOT_COLLECTED_REASON = "Not collected: checkout can't add tax, and no registration is in force";
export const REGISTERED_NOT_COLLECTED = "Not collected: a registration is recorded, but checkout can't add tax yet";

/** What Studio sells. The classes are descriptions for the accountant, not official tax codes. */
export const TAX_CLASSES = {
  credit_pack: "Prepaid credits for AI content generation (digital service)",
  subscription: "Software-as-a-service subscription with monthly credits",
  custom_development: "Custom software development (professional services)",
};

export const REGISTRATION_STATUSES = ["active", "pending", "ended"];
export const REGISTRATION_LABEL = { active: "In force", pending: "Applied for", ended: "Ended" };

const trim = (v) => String(v ?? "").trim();
const ISO_COUNTRY = /^[A-Z]{2}$/;

/** What's wrong with a registration before it's saved. Numbers aren't checked against any register. */
export function registrationProblems(r) {
  const problems = [];
  if (!ISO_COUNTRY.test(trim(r.country))) problems.push("Enter the country as a two-letter code, e.g. US or CA.");
  if (trim(r.country) === "US" && !trim(r.region)) problems.push("Enter the US state.");
  if (!trim(r.tax_type)) problems.push("Enter the kind of tax, e.g. sales tax, GST/HST or VAT.");
  if (!REGISTRATION_STATUSES.includes(r.status)) problems.push("Choose a status.");
  if (r.status !== "pending" && !trim(r.registration_number)) problems.push("Enter the registration number from the tax authority.");
  if (r.status !== "pending" && !trim(r.effective_from)) problems.push("Enter the date it takes effect.");
  if (trim(r.source_note).length < 10) problems.push("Say where this comes from (e.g. the authority's letter, or your accountant), at least 10 characters.");
  return problems;
}

/** Registrations in force on a date. */
export const activeRegistrations = (regs, at = new Date().toISOString()) =>
  regs.filter((r) => r.status === "active" && (!r.effective_from || r.effective_from <= at.slice(0, 10)) && (!r.ended_on || r.ended_on > at.slice(0, 10)));

/** Whether tax is collected, and why not. Collection needs a checkout that can add tax: Base44's can't. */
export function collectionStatus(regs, at) {
  const active = activeRegistrations(regs, at);
  return { collecting: false, registered: active.length > 0, reason: active.length ? REGISTERED_NOT_COLLECTED : NOT_COLLECTED_REASON };
}

/** The payment dates of a plan: monthly plans every month credited, yearly plans once a year. */
export function planPayments(sub) {
  if (!sub.started_at) return [];
  const months = Math.max(0, sub.credited_months ?? 0);
  const step = sub.interval === "year" ? 12 : 1;
  const out = [];
  for (let k = 0; k < months; k += step) out.push({ n: k / step, at: addMonths(sub.started_at, k).toISOString() });
  return out;
}

const row = (o) => ({
  tax_minor: 0, tax_collected: false, jurisdiction: "Unknown (billing address not collected)", ...o,
  total_minor: o.net_minor == null ? null : o.net_minor,
});

/**
 * The records every sale and refund should have, each with a stable key so it's recorded once.
 * `regs` decides which reason is given for not collecting tax at the time of each transaction.
 */
export function buildTaxRecords({ packs = [], subs = [], refunds = [], regs = [] }) {
  const reason = (at) => collectionStatus(regs, at).reason;
  const out = [];
  const refundedByRequest = new Set();
  for (const r of refunds) {
    if (r.status !== "refunded" || !r.refund_amount_minor) continue;
    if (r.purchase_ref) refundedByRequest.add(r.purchase_ref);
    const at = r.confirmed_at ?? r.decided_at ?? r.updated_date;
    out.push(row({
      key: `refund-request:${r.id}`, type: "refund", source: r.kind, source_id: r.id, tenant_id: r.tenant_id, occurred_at: at,
      description: `Refund: ${r.purchase_label || r.kind}`, tax_class: TAX_CLASSES[r.kind] ?? "Other", currency: r.currency ?? "usd",
      net_minor: -Math.abs(r.refund_amount_minor), processor_reference: r.provider_refund_id ?? "", tax_note: reason(at),
    }));
  }
  for (const p of packs) {
    if (!["paid", "refunded"].includes(p.status)) continue;
    const at = p.credited_at ?? p.created_date;
    out.push(row({
      key: `credit-pack:${p.id}`, type: "sale", source: "credit_pack", source_id: p.id, tenant_id: p.tenant_id, occurred_at: at,
      description: `${Number(p.credits).toLocaleString("en-US")} credits (${p.pack_name})`, tax_class: TAX_CLASSES.credit_pack, currency: p.currency ?? "usd",
      net_minor: p.amount_minor, processor_reference: p.checkout_id ?? "", tax_note: reason(at),
    }));
    // Refunded in the payment provider without a request: the amount isn't known here, so it's left for Stripe.
    if (p.status === "refunded" && !refundedByRequest.has(p.id)) {
      const rat = p.refunded_at ?? p.updated_date;
      out.push(row({
        key: `credit-pack-refund:${p.id}`, type: "refund", source: "credit_pack", source_id: p.id, tenant_id: p.tenant_id, occurred_at: rat,
        description: `Refund: ${Number(p.credits).toLocaleString("en-US")} credits (${p.pack_name}), amount to confirm in Stripe`, tax_class: TAX_CLASSES.credit_pack, currency: p.currency ?? "usd",
        net_minor: null, processor_reference: p.checkout_id ?? "", tax_note: reason(rat),
      }));
    }
  }
  for (const s of subs) {
    for (const pay of planPayments(s)) {
      out.push(row({
        key: `subscription:${s.id}:payment:${pay.n}`, type: "sale", source: "subscription", source_id: s.id, tenant_id: s.tenant_id, occurred_at: pay.at,
        description: `${s.plan_name} plan, ${s.interval === "year" ? "year" : "month"} ${pay.n + 1}`, tax_class: TAX_CLASSES.subscription, currency: s.currency ?? "usd",
        net_minor: s.amount_minor, processor_reference: s.subscription_id ?? s.checkout_id ?? "", tax_note: reason(pay.at),
      }));
    }
  }
  return out.sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)));
}

/** Totals for a set of records, by currency. Unknown refund amounts are counted separately. */
export function taxTotals(records) {
  const by = {};
  for (const r of records) {
    const t = (by[r.currency ?? "usd"] ??= { sales_minor: 0, refunds_minor: 0, net_minor: 0, tax_minor: 0, sales: 0, refunds: 0, unknown_refunds: 0 });
    if (r.type === "sale") { t.sales += 1; t.sales_minor += r.net_minor ?? 0; } else { t.refunds += 1; if (r.net_minor == null) t.unknown_refunds += 1; else t.refunds_minor += r.net_minor; }
    t.net_minor = t.sales_minor + t.refunds_minor;
    t.tax_minor += r.tax_minor ?? 0;
  }
  return by;
}

const CSV_COLUMNS = ["occurred_at", "type", "description", "tax_class", "workspace_id", "currency", "net", "tax", "total", "tax_collected", "jurisdiction", "tax_note", "processor_reference", "record_key"];
const cell = (v) => {
  const s = v == null ? "" : String(v);
  // Quote everything, and stop spreadsheet formulas (CSV injection).
  return `"${(/^[=+\-@\t\r]/.test(s) && !/^-\d/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const units = (minor) => (minor == null ? "" : (minor / 100).toFixed(2));

export function taxCsv(records) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of records) {
    lines.push([r.occurred_at, r.type, r.description, r.tax_class, r.tenant_id, String(r.currency ?? "usd").toUpperCase(), units(r.net_minor), units(r.tax_minor), units(r.total_minor), r.tax_collected ? "yes" : "no", r.jurisdiction, r.tax_note, r.processor_reference, r.key].map(cell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
