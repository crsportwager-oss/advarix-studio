// Spending limits (Section 13): shared rules for the Budgets screens and server functions. Pure functions.
// The ledger enforces every limit when credits are reserved; these only describe and validate them.

export const BUDGET_PERIODS = ["daily", "monthly"];
export const SCOPES = ["tenant", "team", "user"];
export const MAX_LIMIT = 100_000_000;
export const NEAR = 0.8;

export const PERIOD_LABEL = { daily: "Daily", monthly: "Monthly", lifetime: "Total" };

/** Problems with a limit someone is setting; empty when valid. null means "no limit". */
export function checkLimit(value) {
  if (value === null) return [];
  if (!Number.isInteger(value) || value < 0 || value > MAX_LIMIT) return [`A limit must be a whole number of credits from 0 to ${MAX_LIMIT.toLocaleString("en-US")}.`];
  return [];
}

/** How much of a limit is used this period, and whether it's near or at the limit. */
export function usage(limit) {
  if (!limit) return null;
  const used = (limit.spent_credits ?? 0) + (limit.reserved_credits ?? 0);
  const left = Math.max(0, limit.limit_credits - used);
  const ratio = limit.limit_credits > 0 ? Math.min(1, used / limit.limit_credits) : 1;
  const state = left === 0 ? "reached" : ratio >= NEAR ? "near" : "ok";
  return { used, left, ratio, state, spent: limit.spent_credits ?? 0, reserved: limit.reserved_credits ?? 0 };
}

/** When a period's usage resets (periods are counted in UTC, as the ledger does). */
export function resetsAt(period, now = new Date()) {
  const d = new Date(now);
  if (period === "daily") return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  if (period === "monthly") return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return null;
}

/** Index a ledger limit list as { "scope:scopeId": { daily, monthly, lifetime } }. */
export function indexLimits(limits) {
  const out = {};
  for (const l of limits ?? []) (out[`${l.scope}:${l.scope_id}`] ??= {})[l.period] = l;
  return out;
}

export const TEAM_NAME_MAX = 60;
export function checkTeamName(name, existing = []) {
  const n = String(name ?? "").trim();
  if (!n) return ["Give the team a name."];
  if (n.length > TEAM_NAME_MAX) return [`Team names can be up to ${TEAM_NAME_MAX} characters.`];
  if (existing.some((t) => t.name.trim().toLowerCase() === n.toLowerCase())) return ["There's already a team with that name."];
  return [];
}
