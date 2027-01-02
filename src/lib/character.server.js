// Server helpers for characters (Section 23): loading a character with its references, licences and
// consent for the checks in src/lib/identity-rules.js, and storing identity results.
import { getOwned } from "@/lib/workspace.server";

/** { character, references: [{ asset, licence, confirmed }], consent } for one of the workspace's characters. */
export async function loadCharacter(entities, workspace, characterId) {
  const character = await getOwned(entities, "Character", characterId, workspace.id);
  const references = await Promise.all((character.references ?? []).map(async (r) => {
    const asset = await entities.Asset.get(r.asset_id).catch(() => null);
    const own = asset?.tenant_id === workspace.id && asset.status !== "deleted" ? asset : null;
    const licence = own?.licence_id ? await entities.Licence.get(own.licence_id).catch(() => null) : null;
    return { asset: own, licence: licence?.tenant_id === workspace.id ? licence : null, confirmed: Boolean(r.confirmed_at && r.confirmed_by) };
  }));
  const consent = character.real_person && character.consent_record_id
    ? await entities.ConsentRecord.get(character.consent_record_id).catch(() => null)
    : null;
  return { character, references, consent: consent?.tenant_id === workspace.id ? consent : null };
}

/** Counts for the Create tab's history: passed, needing review, and corrections made. */
export function identitySummary(checks) {
  const kept = checks.filter((c) => c.state !== "superseded");
  return {
    passed: kept.filter((c) => c.state === "passed").length,
    review: kept.filter((c) => c.state === "review" || c.state === "unscored").length,
    corrections: checks.filter((c) => c.attempt > 0).length,
  };
}
