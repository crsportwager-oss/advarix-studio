// The customer billing summary (pricing v2.1, Section 24). Pure, tested directly.

/** Credits by type: plan credits and free credits with their soonest expiry; bought credits never expire. */
export function groupLots(lots = []) {
  const group = (kind) => {
    const rows = lots.filter((l) => l.kind === kind && l.remaining > 0);
    const soonest = rows.map((l) => l.expires_at).filter(Boolean).sort()[0] ?? null;
    const expiringSoonest = soonest ? rows.filter((l) => l.expires_at === soonest).reduce((s, l) => s + l.remaining, 0) : 0;
    return { total: rows.reduce((s, l) => s + l.remaining, 0), expires_at: soonest, expiring: expiringSoonest };
  };
  return { plan: group("subscription"), free: group("promotional"), bought: group("purchased").total };
}

/**
 * How much each offered format the remaining credits can make (the cost calculator). `models` are the
 * offered models ({ id, label, unitLabel }); `prices` the ledger's current prices for them.
 */
export function creditCalculator(available, models, prices) {
  return models.map((m) => {
    const p = prices.find((x) => x.provider_model_id === m.id);
    if (!p?.credits_per_unit) return null;
    return { id: m.id, label: m.label, unit_label: m.unitLabel, credits_per_unit: p.credits_per_unit, count: Math.floor(Math.max(0, available) / p.credits_per_unit) };
  }).filter(Boolean);
}

/** Storage used against the plan's allowance, if the plan sets one. */
export function storageUse(assets = [], limitGb = null) {
  const bytes = assets.filter((a) => a.status !== "deleted" && a.status !== "rejected").reduce((s, a) => s + (Number(a.size_bytes) || 0), 0);
  const limit = Number.isFinite(limitGb) && limitGb > 0 ? limitGb * 1024 ** 3 : null;
  return { bytes, limit_bytes: limit, percent: limit ? Math.min(100, Math.round((bytes / limit) * 100)) : null };
}

export const monthStart = (now = Date.now()) => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
};

export function formatBytes(n) {
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
