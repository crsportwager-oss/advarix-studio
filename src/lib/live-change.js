// Second confirmation for changes that affect live prices or credit values (pricing v2.1, Section 23).
// Pure: used by the admin dialogs to show a review step, and by the server to insist on it.

const differs = (a, b) => (a ?? null) !== (b ?? null);

function liveChanges(before, after, fields) {
  const live = before?.status === "active" || after?.status === "active";
  if (!live) return [];
  return fields.filter((f) => differs(before?.[f], after?.[f])).map((f) => ({ field: f, before: before?.[f] ?? null, after: after?.[f] ?? null }));
}

/** What a plan save changes that customers would see or pay, or [] when nothing live changes. */
export const planLiveChanges = (before, after) => liveChanges(before, after, ["status", "monthly_price", "yearly_price", "included_credits", "yearly_enabled", "yearly_credits"]);
/** The same for a credit pack. */
export const packLiveChanges = (before, after) => liveChanges(before, after, ["status", "price_minor", "currency", "credits"]);
/** The same for a model price: what a customer is charged, or whether the model can be used. */
export const priceLiveChanges = (before, after) => liveChanges(before, after, ["status", "credits_per_unit", "min_credits"]);

export const CONFIRM_MESSAGE = "This changes what customers pay or get. Review the change and confirm it.";
