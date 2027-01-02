// Section 45: an owner downloads everything their workspace holds, as one JSON file. Pure: the table
// list, the fields that never leave, and the file itself; the server function reads the records.
//
// Left out on purpose: secrets (review link tokens and passwords, unsubscribe tokens, push device keys,
// storage keys), each member's personal notification settings and notification history (members export
// their own from My work), and the files themselves (downloaded from the asset library).

export const WORKSPACE_EXPORT_VERSION = 1;
export const TABLE_MAX = 20000;
/** One export per workspace in this many minutes. */
export const EXPORT_COOLDOWN_MINUTES = 10;

/**
 * Each table: the Base44 entity, a heading, and either `keep` (only these fields) or `drop` (all but these).
 * Base44's own record fields (id, created_date, updated_date, created_by) are kept unless listed.
 */
export const EXPORT_TABLES = {
  projects: { entity: "Project", label: "Projects" },
  briefs: { entity: "Brief", label: "Briefs" },
  assets: { entity: "Asset", label: "Assets (details, not the files)", drop: ["storage_key"] },
  asset_versions: { entity: "AssetVersion", label: "Asset versions", drop: ["storage_key"] },
  collections: { entity: "Collection", label: "Collections" },
  brands: { entity: "Brand", label: "Brand kits" },
  approved_claims: { entity: "ApprovedClaim", label: "Approved claims" },
  consent_records: { entity: "ConsentRecord", label: "Consent records" },
  licences: { entity: "Licence", label: "Licences" },
  comments: { entity: "Comment", label: "Comments" },
  tasks: { entity: "Task", label: "Tasks" },
  ads: { entity: "Ad", label: "Ads" },
  ad_publishes: { entity: "AdPublish", label: "Ads sent to ad platforms" },
  ad_connections: { entity: "AdAccountConnection", label: "Ad account connections", drop: ["token_encrypted", "oauth_nonce_hash", "oauth_nonce_expires_at"] },
  review_links: { entity: "ReviewLink", label: "Review links", drop: ["token_hash", "token_hint", "password_salt", "password_hash", "failed_attempts", "locked_until"] },
  review_comments: { entity: "ReviewComment", label: "Outside reviewer comments" },
  teams: { entity: "Team", label: "Teams" },
  members: { entity: "Membership", label: "Members", keep: ["id", "user_email", "role", "team_id", "status", "invited_by", "invite_expires_at", "created_date"] },
  generations: { entity: "Generation", label: "Generations", drop: ["idempotency_key"] },
  scripts: { entity: "Script", label: "Scripts" },
  script_versions: { entity: "ScriptVersion", label: "Script versions" },
  storyboards: { entity: "Storyboard", label: "Storyboards" },
  characters: { entity: "Character", label: "Characters" },
  virtual_influencers: { entity: "VirtualInfluencer", label: "Virtual influencers" },
  products: { entity: "Product", label: "Products" },
  testimonials: { entity: "Testimonial", label: "Testimonials" },
  viral_tests: { entity: "ViralTest", label: "Short-video tests" },
  audio_mixes: { entity: "AudioMix", label: "Audio mixes" },
  localizations: { entity: "Localization", label: "Language versions (transcripts, translations, dubbing)" },
  performance_results: { entity: "PerformanceResult", label: "Short-video results" },
  identity_checks: { entity: "IdentityCheck", label: "Identity checks" },
  credit_purchases: { entity: "CreditPurchase", label: "Credit purchases" },
  subscriptions: { entity: "Subscription", label: "Subscriptions" },
  tax_records: { entity: "TaxRecord", label: "Tax records", drop: ["key"] },
  agreement_acceptances: { entity: "AgreementAcceptance", label: "Purchase terms agreed to", drop: ["documents"] },
  tax_exemptions: { entity: "TaxExemption", label: "Tax exemptions", drop: ["recorded_by_email"] },
  refund_requests: { entity: "RefundRequest", label: "Refund requests", drop: ["attachments", "provider_payment_id", "history"] },
  escalation_events: { entity: "EscalationEvent", label: "Escalations" },
  activity: { entity: "ActivityEvent", label: "Activity log" },
};

const WORKSPACE_KEEP = ["id", "name", "type", "region", "status", "plan_id", "parent_workspace_id", "onboarding", "notification_policy", "default_email_delivery", "escalation_rules", "escalations_on", "email_templates", "created_date", "updated_date"];
/** Never exported from any table, whatever the list above says. */
const NEVER = new Set(["tenant_id", "storage_key", "token_hash", "token_hint", "password_salt", "password_hash", "email_unsubscribe_token", "idempotency_key", "endpoint", "auth", "p256dh"]);

const pick = (record, keep) => Object.fromEntries(keep.filter((k) => k in record).map((k) => [k, record[k]]));

/** One record as it goes in the file. */
export function cleanRecord(table, record) {
  const spec = EXPORT_TABLES[table];
  if (!spec || !record) return null;
  const base = spec.keep ? pick(record, spec.keep) : Object.fromEntries(Object.entries(record).filter(([k]) => !(spec.drop ?? []).includes(k)));
  const out = Object.fromEntries(Object.entries(base).filter(([k]) => !NEVER.has(k)));
  if (table === "review_links") out.has_password = Boolean(record.password_hash);
  return out;
}

export const cleanWorkspace = (workspace) => Object.fromEntries(Object.entries(pick(workspace ?? {}, WORKSPACE_KEEP)).filter(([k]) => !NEVER.has(k)));

/**
 * The file. `tables`: { [table]: { items, more } } read for this workspace only.
 * Records from another workspace are dropped here as well as in the query.
 */
export function workspaceExportFile({ workspace, tables, now = Date.now(), exportedBy }) {
  const out = {};
  const counts = {};
  const truncated = [];
  for (const [table, spec] of Object.entries(EXPORT_TABLES)) {
    const read = tables[table] ?? { items: [], more: false };
    const rows = read.items.filter((r) => r?.tenant_id === workspace.id).map((r) => cleanRecord(table, r));
    out[table] = rows;
    counts[table] = rows.length;
    if (read.more) truncated.push(spec.label);
  }
  const file = {
    export: "advarix-workspace-data",
    version: WORKSPACE_EXPORT_VERSION,
    generated_at: new Date(now).toISOString(),
    exported_by: exportedBy ?? null,
    workspace: cleanWorkspace(workspace),
    counts,
    truncated,
    not_included: [
      "The files themselves: download them from the asset library.",
      "Each member's notification settings, inbox and email or push history: members export their own from My work.",
      "Secrets such as review link passwords, sign-in and unsubscribe tokens, and device keys.",
      "Credit balances and spending, which the credit ledger keeps: see Credits and the activity log.",
    ],
    tables: out,
  };
  return { text: JSON.stringify(file, null, 2), counts, truncated, rows: Object.values(counts).reduce((a, b) => a + b, 0) };
}
