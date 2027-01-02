// Activity log (Section 39): what each recorded action means and how it reads. Pure, shared by the
// server and the Activity page. Events are written by src/lib/activity.server.js and never edited.

export const CATEGORIES = {
  workspace: "Workspace",
  members: "Members",
  projects: "Projects",
  assets: "Assets",
  rights: "Rights",
  creation: "Creation",
  billing: "Billing",
  budgets: "Budgets",
  reviews: "Reviews",
  collaboration: "Comments and tasks",
};

// action → [category, past-tense phrase]. The phrase is followed by the target's name.
export const ACTIONS = {
  "workspace.create": ["workspace", "created the workspace"],
  "workspace.rename": ["workspace", "renamed the workspace to"],
  "workspace.onboarding": ["workspace", "finished setting up"],
  "workspace.notifications": ["workspace", "changed the workspace's notification settings"],
  "workspace.escalation_export": ["workspace", "exported escalations"],
  "workspace.data_export": ["workspace", "exported the workspace's data"],
  "workspace.delete_requested": ["workspace", "asked to delete the workspace"],
  "workspace.restored": ["workspace", "restored the workspace"],
  "workspace.escalation_history_export": ["workspace", "downloaded the escalation history"],
  "workspace.escalation_rules": ["workspace", "changed the escalation rules"],
  "workspace.email_templates": ["workspace", "changed the wording of notification emails"],
  "workspace.notifications_export": ["workspace", "downloaded the notification delivery summary"],
  "member.invite": ["members", "invited"],
  "member.join": ["members", "joined the workspace"],
  "member.decline": ["members", "declined the invitation"],
  "member.role": ["members", "changed the role of"],
  "member.remove": ["members", "removed"],
  "member.leave": ["members", "left the workspace"],
  "project.create": ["projects", "created the project"],
  "project.update": ["projects", "updated the project"],
  "project.cap": ["budgets", "changed the spending cap of"],
  "brand.save": ["projects", "saved the brand kit"],
  "brand.delete": ["projects", "deleted the brand kit"],
  "brief.save": ["projects", "saved a brief for"],
  "brief.approve": ["projects", "approved a brief for"],
  "asset.upload": ["assets", "uploaded"],
  "asset.update": ["assets", "edited"],
  "asset.delete": ["assets", "deleted"],
  "collection.create": ["assets", "created the collection"],
  "collection.delete": ["assets", "deleted the collection"],
  "consent.record": ["rights", "recorded a consent"],
  "consent.withdraw": ["rights", "recorded a consent withdrawal"],
  "licence.save": ["rights", "saved the licence"],
  "licence.delete": ["rights", "deleted the licence"],
  "generation.approve": ["creation", "approved a generation in"],
  "generation.cancel": ["creation", "declined an estimate in"],
  "script.approve": ["creation", "approved AI writing for the script"],
  "script.edit": ["creation", "saved a new version of the script"],
  "script.restore": ["creation", "restored an earlier version of the script"],
  "script.lock": ["creation", "locked a line in the script"],
  "script.unlock": ["creation", "unlocked a line in the script"],
  "script.delete": ["creation", "deleted the script"],
  "storyboard.create": ["creation", "made the storyboard"],
  "storyboard.edit": ["creation", "changed a panel in the storyboard"],
  "storyboard.reorder": ["creation", "reordered the storyboard"],
  "storyboard.scene": ["creation", "changed a scene in the storyboard"],
  "storyboard.approve_panel": ["creation", "approved a panel in the storyboard"],
  "storyboard.unapprove_panel": ["creation", "withdrew approval of a panel in the storyboard"],
  "storyboard.delete": ["creation", "deleted the storyboard"],
  "character.create": ["creation", "made the character"],
  "character.edit": ["creation", "changed the character"],
  "character.archive": ["creation", "archived the character"],
  "character.restore": ["creation", "restored the character"],
  "character.identity_checked": ["creation", "checked images for identity drift of"],
  "character.review": ["creation", "reviewed an image of"],
  "influencer.create": ["creation", "made the virtual influencer"],
  "influencer.edit": ["creation", "changed the virtual influencer"],
  "influencer.archive": ["creation", "archived the virtual influencer"],
  "influencer.restore": ["creation", "restored the virtual influencer"],
  "influencer.post_save": ["creation", "planned a post for"],
  "influencer.post_delete": ["creation", "removed a planned post from"],
  "influencer.post_approve": ["reviews", "approved a post for"],
  "influencer.post_return": ["reviews", "returned a post to draft for"],
  "influencer.export": ["creation", "exported a post of"],
  "claim.approve": ["rights", "approved a claim for"],
  "claim.withdraw": ["rights", "withdrew a claim for"],
  "ad.approve": ["reviews", "approved the ad"],
  "ad.unapprove": ["reviews", "withdrew approval of the ad"],
  "ad.write_variants": ["creation", "wrote ad variants in"],
  "product.save": ["assets", "saved the product"],
  "product.delete": ["assets", "deleted the product"],
  "product.import": ["assets", "read a product page for"],
  "testimonial.record": ["rights", "recorded a testimonial for"],
  "testimonial.withdraw": ["rights", "withdrew a testimonial for"],
  "localize.save": ["creation", "saved the language versions of"],
  "localize.transcribe": ["creation", "transcribed"],
  "localize.translate": ["creation", "translated"],
  "localize.correct": ["reviews", "corrected a translation in"],
  "localize.dub": ["creation", "dubbed"],
  "localize.voice_preserve": ["rights", "preserved a speaker's voice for dubbing in"],
  "localize.voice_remove": ["rights", "removed a preserved voice from"],
  "localize.export": ["creation", "exported the language versions of"],
  "music.generate": ["creation", "made music for"],
  "music.licence_download": ["rights", "downloaded the music licence for"],
  "audio.save": ["creation", "saved the audio mix"],
  "audio.delete": ["creation", "deleted the audio mix"],
  "audio.export": ["creation", "exported the audio mix"],
  "audio.generate_sound": ["creation", "made a sound for"],
  "viral.save": ["creation", "saved the short-video test"],
  "viral.delete": ["creation", "deleted the short-video test"],
  "viral.export": ["creation", "exported a variant of"],
  "viral.storyboard": ["creation", "made a vertical storyboard from"],
  "viral.write_variants": ["creation", "wrote variants for"],
  "viral.import_results": ["projects", "imported results for"],
  "viral.remove_results": ["projects", "removed results from"],
  "project.identity_settings": ["creation", "changed the identity settings of"],
  "ad.save": ["creation", "saved the ad"],
  "ad.delete": ["creation", "deleted the ad"],
  "ad.export": ["creation", "downloaded the ad sheet for"],
  "ad.publish": ["creation", "sent to Meta, paused:"],
  "adaccount.connect": ["workspace", "connected a Meta ad account"],
  "adaccount.choose": ["workspace", "chose the Meta ad account"],
  "adaccount.disconnect": ["workspace", "disconnected the Meta ad account"],
  "credits.purchase_start": ["billing", "started buying"],
  "credits.purchase_paid": ["billing", "bought"],
  "credits.purchase_refunded": ["billing", "recorded a refund, taking back unused credits, for"],
  "plan.subscribe_start": ["billing", "started subscribing to"],
  "plan.active": ["billing", "subscribed to"],
  "plan.cancel": ["billing", "cancelled"],
  "refund.requested": ["billing", "asked for a refund of"],
  "refund.withdrawn": ["billing", "withdrew the refund request for"],
  "refund.rejected": ["billing", "had a refund request declined for"],
  "refund.approved": ["billing", "had a refund approved, waiting for the payment processor, for"],
  "refund.refunded": ["billing", "was refunded for"],
  "budget.set": ["budgets", "set a spending limit for"],
  "budget.remove": ["budgets", "removed a spending limit for"],
  "team.save": ["budgets", "saved the team"],
  "team.archive": ["budgets", "archived the team"],
  "team.member": ["budgets", "moved"],
  "review.create": ["reviews", "created the review link"],
  "review.revoke": ["reviews", "turned off the review link"],
  "review.reply": ["reviews", "replied on"],
  "review.resolve": ["reviews", "resolved a comment on"],
  "review.comment": ["reviews", "commented on"],
  "review.approve": ["reviews", "approved an asset on"],
  "review.changes": ["reviews", "asked for changes on"],
  "comment.add": ["collaboration", "commented on"],
  "comment.delete": ["collaboration", "deleted a comment on"],
  "comment.resolve": ["collaboration", "resolved a thread on"],
  "task.create": ["collaboration", "created the task"],
  "task.update": ["collaboration", "edited the task"],
  "task.assign": ["collaboration", "assigned the task"],
  "task.status": ["collaboration", "moved the task"],
  "task.delete": ["collaboration", "deleted the task"],
};

export const categoryOf = (action) => ACTIONS[action]?.[0] ?? "workspace";
export const actionsIn = (category) => Object.keys(ACTIONS).filter((a) => ACTIONS[a][0] === category);

/** "Ada invited sam@example.com" — the target name is shown as given, never as HTML. */
export function describe(event) {
  const phrase = ACTIONS[event.action]?.[1] ?? event.action;
  const who = event.actor_name || event.actor_email || (event.actor_type === "system" ? "Advarix Studio" : "Someone");
  return { who, phrase, target: event.target_name ?? "" };
}

const DETAIL_MAX_KEYS = 12;
const DETAIL_MAX_STRING = 200;
/** Keep event details small and plain: a few short strings, numbers and booleans. */
export function cleanDetail(detail) {
  const out = {};
  for (const [k, v] of Object.entries(detail ?? {}).slice(0, DETAIL_MAX_KEYS)) {
    if (v == null) out[k] = null;
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else out[k] = String(v).slice(0, DETAIL_MAX_STRING);
  }
  return out;
}

const DANGEROUS_START = /^[=+\-@\t\r]/;
/** One CSV cell, quoted, with spreadsheet formulas defused (a leading = + - @ becomes text). */
export function csvCell(value) {
  let s = value == null ? "" : String(value);
  if (DANGEROUS_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
