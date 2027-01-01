// Profitability report (Section 28): revenue from Studio's own payment records, costs from the ledger.
// Pure, so it's tested directly. Amounts are US dollars; payments in other currencies are counted apart
// and left out of the totals, never converted at a guessed rate.

import { PAYMENT_FEES } from "@/lib/billing";

export const PROFIT_DEFAULTS = {
  marginFloor: 0.6, // alert when a margin falls below this (the pricing document's target)
  failedShareMax: 0.05, // alert when failed jobs cost more than this share of provider spend
  infraMonthlyUsd: 0, // hosting, storage and other running costs, entered by staff
  minCostForAlertUsd: 1, // ignore models and customers that have cost less than this in the period
};

export const PERIODS = { "7d": 7, "30d": 30, "90d": 90 };

const DAY = 86_400_000;
const micros = (v) => (Number(v) || 0) / 1_000_000;
const round2 = (v) => Math.round(v * 100) / 100;
const margin = (revenue, cost) => (revenue > 0 ? (revenue - cost) / revenue : null);

/** A live subscription's price per month in USD, or null if it isn't live or isn't in USD. */
export function monthlyUsd(sub, now = Date.now()) {
  if (!["active", "canceling"].includes(sub?.status)) return null;
  if (sub.paid_until && Date.parse(sub.paid_until) < now) return null;
  if (String(sub.currency ?? "usd").toLowerCase() !== "usd") return null;
  const amount = (Number(sub.amount_minor) || 0) / 100;
  return sub.interval === "year" || sub.interval === "yearly" ? amount / 12 : amount;
}

/** Whether a credit purchase counts as paid revenue in [since, until): paid, not refunded, in the period. */
function purchaseInPeriod(p, since, until) {
  if (p?.status !== "paid" || p.refunded_at) return false;
  const at = Date.parse(p.credited_at ?? p.created_date ?? "");
  return at >= since && at < until;
}

function fees(amountUsd, recurring) {
  if (!(amountUsd > 0)) return 0;
  return amountUsd * (PAYMENT_FEES.percent + (recurring ? PAYMENT_FEES.recurringPercent : 0)) + PAYMENT_FEES.fixedUsd;
}

/**
 * @param {object} p
 * @param {object} p.report         the ledger's profitability report
 * @param {object[]} p.subscriptions Subscription records
 * @param {object[]} p.purchases    CreditPurchase records
 * @param {number|null} p.creditPriceMicros the lowest price a customer pays per credit (values credit use)
 * @param {object} p.settings       { marginFloor, failedShareMax, infraMonthlyUsd, minCostForAlertUsd }
 * @param {object} p.names          { tenants: {id: name}, projects: {id: name}, models: {id: label} }
 */
export function buildProfitReport({ report, subscriptions = [], purchases = [], creditPriceMicros = null, settings = {}, names = {}, now = Date.now() }) {
  const cfg = { ...PROFIT_DEFAULTS, ...settings };
  const since = Date.parse(report.since);
  const until = Date.parse(report.until);
  const days = Math.max(1 / 24, (until - since) / DAY);
  const share = days / 30; // the part of a month the period covers
  const creditUsd = creditPriceMicros > 0 ? micros(creditPriceMicros) : null;
  const tenantName = (id) => names.tenants?.[id] ?? "Deleted workspace";
  const modelName = (id) => names.models?.[id] ?? id;

  // Revenue. Subscriptions: what live plans bring in per month, spread over the period. Packs: paid in the period.
  let mrr = 0;
  let otherCurrency = 0;
  const subRevenue = {}; // tenant -> USD in period
  const planOf = {}; // tenant -> plan name
  for (const s of subscriptions) {
    const m = monthlyUsd(s, now);
    if (m == null) {
      if (["active", "canceling"].includes(s?.status) && String(s.currency ?? "usd").toLowerCase() !== "usd") otherCurrency += 1;
      continue;
    }
    mrr += m;
    subRevenue[s.tenant_id] = (subRevenue[s.tenant_id] ?? 0) + m * share;
    planOf[s.tenant_id] = s.plan_name ?? "Plan";
  }
  const packRevenue = {};
  for (const p of purchases) {
    if (!purchaseInPeriod(p, since, until)) continue;
    if (String(p.currency ?? "usd").toLowerCase() !== "usd") { otherCurrency += 1; continue; }
    packRevenue[p.tenant_id] = (packRevenue[p.tenant_id] ?? 0) + (Number(p.amount_minor) || 0) / 100;
  }
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const subscriptionUsd = sum(subRevenue);
  const packUsd = sum(packRevenue);
  const revenueUsd = subscriptionUsd + packUsd;
  const subFees = subscriptions.reduce((a, s) => { const m = monthlyUsd(s, now); return m == null ? a : a + fees(m, true) * share; }, 0);
  const packFees = purchases.filter((p) => purchaseInPeriod(p, since, until) && String(p.currency ?? "usd").toLowerCase() === "usd")
    .reduce((a, p) => a + fees((Number(p.amount_minor) || 0) / 100, false), 0);
  const feesUsd = subFees + packFees;

  // Costs.
  const providerUsd = report.models.reduce((a, m) => a + micros(m.cost_micros), 0);
  const failedUsd = report.models.reduce((a, m) => a + micros(m.failed_cost_micros), 0);
  const infraUsd = (Number(cfg.infraMonthlyUsd) || 0) * share;
  const grossProfitUsd = revenueUsd - providerUsd - feesUsd - infraUsd;
  const credits = report.models.reduce((a, m) => a + m.credits, 0);
  const delivered = report.models.reduce((a, m) => a + m.delivered, 0);

  const paying = new Set([...Object.keys(subRevenue), ...Object.keys(packRevenue)]);

  // Per model: credit use valued at the lowest credit price (so margins here are the worst case).
  const models = report.models.map((m) => {
    const cost = micros(m.cost_micros);
    const revenue = creditUsd != null ? m.credits * creditUsd : null;
    return {
      id: m.provider_model_id, name: modelName(m.provider_model_id), unit: m.unit,
      delivered: m.delivered, failed: m.failed_technical, blocked: m.failed_policy, units: m.units, credits: m.credits,
      costUsd: round2(cost), failedCostUsd: round2(micros(m.failed_cost_micros)), revenueUsd: revenue == null ? null : round2(revenue),
      costPerUnitUsd: m.units > 0 ? cost / m.units : null, margin: revenue == null ? null : margin(revenue, cost),
    };
  });

  // Per customer: their plan's share of the period plus packs bought, against what their jobs cost.
  const tenantIds = new Set([...report.tenants.map((t) => t.tenant_id), ...paying]);
  const usageOf = Object.fromEntries(report.tenants.map((t) => [t.tenant_id, t]));
  const customers = [...tenantIds].map((id) => {
    const u = usageOf[id];
    const revenue = (subRevenue[id] ?? 0) + (packRevenue[id] ?? 0);
    const cost = micros(u?.cost_micros ?? 0);
    return { id, name: tenantName(id), plan: planOf[id] ?? null, revenueUsd: round2(revenue), costUsd: round2(cost), profitUsd: round2(revenue - cost), margin: margin(revenue, cost), credits: u?.credits ?? 0 };
  }).sort((a, b) => a.profitUsd - b.profitUsd);

  // Per plan.
  const plans = {};
  for (const c of customers) {
    const key = c.plan ?? "No plan";
    plans[key] ??= { name: key, workspaces: 0, revenueUsd: 0, costUsd: 0 };
    plans[key].workspaces += 1;
    plans[key].revenueUsd += subRevenue[c.id] ?? 0;
    plans[key].costUsd += c.costUsd;
  }
  const subscriptionsByPlan = Object.values(plans).map((p) => ({ ...p, revenueUsd: round2(p.revenueUsd), costUsd: round2(p.costUsd), margin: margin(p.revenueUsd, p.costUsd) }))
    .sort((a, b) => b.revenueUsd - a.revenueUsd);

  const projects = report.projects.map((p) => ({
    id: p.project_id, tenant: tenantName(p.tenant_id), name: names.projects?.[p.project_id] ?? "Project",
    costUsd: round2(micros(p.cost_micros)), credits: p.credits, delivered: p.delivered,
  }));

  const unitCost = (unit) => {
    const rows = report.models.filter((m) => m.unit === unit);
    const units = rows.reduce((a, m) => a + m.units, 0);
    return units > 0 ? rows.reduce((a, m) => a + micros(m.cost_micros), 0) / units : null;
  };

  const liabilityCredits = report.liabilities.purchased + report.liabilities.subscription + report.liabilities.promotional + report.liabilities.reserved;

  const totals = {
    mrrUsd: round2(mrr), arrUsd: round2(mrr * 12), revenueUsd: round2(revenueUsd), subscriptionUsd: round2(subscriptionUsd), packUsd: round2(packUsd),
    revenuePerCustomerUsd: paying.size ? round2(revenueUsd / paying.size) : null, payingCustomers: paying.size,
    providerUsd: round2(providerUsd), failedUsd: round2(failedUsd), feesUsd: round2(feesUsd), infraUsd: round2(infraUsd),
    grossProfitUsd: round2(grossProfitUsd), grossMargin: margin(revenueUsd, revenueUsd - grossProfitUsd),
    credits, delivered,
    costPerImageUsd: unitCost("image"), costPerVideoSecondUsd: unitCost("second"),
    // Every job's cost, failed ones included, spread over the jobs customers received.
    costPerDeliveredJobUsd: delivered > 0 ? providerUsd / delivered : null,
    liabilityCredits, liabilityUsd: creditUsd != null ? round2(liabilityCredits * creditUsd) : null,
    otherCurrency,
  };

  return {
    since: report.since, until: report.until, asOf: report.as_of, days: Math.round(days),
    totals, models, customers: customers.slice(0, 50), subscriptions: subscriptionsByPlan, projects,
    failures: report.failures.map((f) => ({ kind: f.failure_kind, jobs: f.jobs, costUsd: round2(micros(f.cost_micros)) })),
    liabilities: report.liabilities,
    alerts: profitAlerts({ totals, models, customers, cfg }),
  };
}

/** Alerts when costs break the configured thresholds (Section 28). Small amounts are ignored to avoid noise. */
export function profitAlerts({ totals, models, customers, cfg }) {
  const pct = (v) => `${Math.floor(v * 100)}%`; // rounded down, like the margin cells
  const floor = cfg.marginFloor;
  const alerts = [];
  if (totals.grossMargin != null && totals.revenueUsd >= cfg.minCostForAlertUsd && totals.grossMargin < floor) {
    alerts.push({ key: "overall", severity: totals.grossMargin < 0 ? "critical" : "warning", text: `Gross margin is ${pct(totals.grossMargin)}, below the ${pct(floor)} target.` });
  }
  for (const m of models) {
    if (m.margin != null && m.costUsd >= cfg.minCostForAlertUsd && m.margin < floor) {
      alerts.push({ key: `model:${m.id}`, modelId: m.id, severity: m.margin < 0 ? "critical" : "warning", text: `${m.name} earns a ${pct(m.margin)} margin at the lowest credit price, below the ${pct(floor)} target.` });
    }
  }
  if (totals.providerUsd >= cfg.minCostForAlertUsd && totals.failedUsd / totals.providerUsd > cfg.failedShareMax) {
    alerts.push({ key: "failed", severity: "warning", text: `Failed jobs cost $${totals.failedUsd.toFixed(2)}, ${pct(totals.failedUsd / totals.providerUsd)} of provider spend (limit ${pct(cfg.failedShareMax)}).` });
  }
  const losing = customers.filter((c) => c.costUsd >= cfg.minCostForAlertUsd && c.profitUsd < 0);
  if (losing.length) {
    alerts.push({ key: "customers", severity: "warning", text: `${losing.length} ${losing.length === 1 ? "workspace costs" : "workspaces cost"} more than ${losing.length === 1 ? "it pays" : "they pay"} in this period.` });
  }
  return alerts;
}

/** The profit alert email to platform admins: model alerts only, each at most once a day. */
export function profitAlertEmail(alerts, { appUrl } = {}) {
  const lines = alerts.map((a) => `- ${a.text}`);
  const link = appUrl ? `${appUrl.replace(/\/$/, "")}/admin/profit` : null;
  const text = `Advarix Studio profit alert\n\n${lines.join("\n")}\n\n${link ? `See the report: ${link}\n` : ""}You can pause a model from the report while you change its price.`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = `<p><strong>Advarix Studio profit alert</strong></p><ul>${alerts.map((a) => `<li>${esc(a.text)}</li>`).join("")}</ul>${link ? `<p><a href="${esc(link)}">See the report</a></p>` : ""}<p>You can pause a model from the report while you change its price.</p>`;
  return { subject: `Profit alert: ${alerts.length} ${alerts.length === 1 ? "issue" : "issues"}`, text, html };
}

/** Alerts not yet emailed today; returns them and the updated sent-on map (alert key -> YYYY-MM-DD). */
export function dueAlerts(alerts, sent = {}, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  const due = alerts.filter((a) => sent[a.key] !== today);
  const next = Object.fromEntries(Object.entries(sent).filter(([, d]) => d === today));
  for (const a of due) next[a.key] = today;
  return { due, sent: next };
}
