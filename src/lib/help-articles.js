// Help articles (Section 43). Each describes how Advarix Studio works today; numbers come from the
// rules in the code so the text can't drift from what the app does. Plain text only: rendered as text.
import { CONSENT_USES } from "@/lib/rights";
import { REVIEW } from "@/lib/review-links";
import { ROLE_HELP, ROLE_LABELS } from "@/lib/roles";
import { DELETION_GRACE_DAYS } from "@/lib/workspace-deletion";

const days = (n) => `${n} day${n === 1 ? "" : "s"}`;
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}` : xs[0]);

export const HELP_ARTICLES = [
  {
    slug: "getting-started",
    title: "Getting started",
    summary: "Workspaces, projects, brand kits and inviting your team.",
    keywords: "start setup workspace project invite team onboarding",
    sections: [
      { heading: "Workspaces", body: ["A workspace holds your projects, brand kits, team and credits. Agencies can keep one per client. Switch between them from Your workspaces."] },
      { heading: "Your first project", body: ["Create a project from Projects. Give it a brief, choose a brand kit, and set a spending cap if you want one. Images you make are saved to the project's assets with the prompt and model recorded."] },
      { heading: "Bring in your team", body: ["Owners and admins invite people from Team and choose each person's role. Invitations are sent by email; the person accepts after signing in with that address."] },
    ],
  },
  {
    slug: "credits",
    title: "How credits and charging work",
    summary: "What you pay for, when credits are held, and what happens when something fails.",
    keywords: "credits charge charged cost price balance pay estimate approve refund failed expire expiry roll over free",
    sections: [
      { heading: "You approve every price first", body: ["Before anything is made, Studio shows the most it can cost. Nothing is charged until you approve that price."] },
      { heading: "Held, then charged for what's delivered", body: ["When you approve, the full amount is held from your balance so it can't be spent twice. When the job finishes you're charged only for what was actually delivered, and the rest is released straight back to your balance."] },
      { heading: "Failures aren't charged", body: ["If the image service fails, or refuses a request under its content rules, you aren't charged for it. The job shows \"Failed, not charged\" or \"Refused, not charged\"."] },
      { heading: "Never more than you approved", body: ["If a job ends up costing more than the price you approved, you pay only the approved price. Studio covers the difference."] },
      { heading: "Which credits are used first", body: ["Plan credits are added each month and expire when that month ends; they don't roll over. Free introductory credits may have an end date too. Credits bought in packs never expire. Studio always spends the credits that expire soonest first, so you lose as few as possible."] },
      { heading: "Where to see it", body: ["Credits shows your balance, what's held, and every purchase, charge and release. Owners, admins and billing members can also buy credits and set budgets."] },
    ],
  },
  {
    slug: "budgets",
    title: "Budgets and spending caps",
    summary: "Daily and monthly limits for the workspace, a team or a person, and caps per project.",
    keywords: "budget limit cap spend daily monthly team project overrun",
    sections: [
      { heading: "Limits", body: ["Owners, admins and billing members set daily or monthly credit limits for the whole workspace, for a team, or for one person, from Budgets. A job that would go over a limit is stopped before anything is charged."] },
      { heading: "When limits reset", body: ["Daily limits reset at midnight UTC and monthly limits on the 1st of the month, UTC. Budgets shows a warning once 80% of a limit is used."] },
      { heading: "Project caps", body: ["Each project can have a maximum approved spend. Jobs that would take the project past it are refused."] },
    ],
  },
  {
    slug: "roles",
    title: "Roles and what each can do",
    summary: "Owner, admin, editor, reviewer, viewer and billing.",
    keywords: "role roles permission owner admin editor reviewer viewer billing access",
    sections: [
      { heading: "The roles", body: Object.entries(ROLE_HELP).map(([k, v]) => `${ROLE_LABELS[k]}: ${v}.`) },
      { heading: "Changing roles", body: ["Owners and admins change roles and remove people from Team. A workspace always keeps at least one owner."] },
    ],
  },
  {
    slug: "review-links",
    title: "Sharing work with clients for review",
    summary: "Review links: expiry, passwords, downloads and approvals.",
    keywords: "review link client share approve feedback password expire download",
    sections: [
      { heading: "What a review link shows", body: [`A review link shows outside reviewers only the assets you chose (up to ${REVIEW.MAX_ASSETS}), and nothing else in your workspace. They don't need an account.`] },
      { heading: "Keeping it safe", body: [`Links expire after ${list(REVIEW.EXPIRY_DAYS.map(days))}, whichever you choose. You can add a password; after ${REVIEW.MAX_FAILED} wrong passwords in a row the link locks for ${REVIEW.LOCK_MINUTES} minutes. Downloads are off unless you allow them, and you can revoke a link at any time.`] },
      { heading: "Feedback", body: ["Reviewers can comment, approve, or ask for changes on each asset. You're told when feedback arrives, and it's kept with the project."] },
    ],
  },
  {
    slug: "consent-and-licences",
    title: "Consent and licences",
    summary: "Using a real person's likeness, and making sure reference images may be used.",
    keywords: "consent likeness model person release licence license rights reference commercial withdraw expire",
    sections: [
      { heading: "Consent records", body: ["To generate images of a real person's likeness, record their consent first under Rights, with their signed consent document attached. Consent covers their likeness, their voice, or both, and lists what it may be used for.", `The uses you can record are: ${Object.values(CONSENT_USES).join("; ")}.`] },
      { heading: "If consent ends", body: ["When consent is withdrawn or expires, Studio stops new jobs that use that person, even ones already priced but not yet approved."] },
      { heading: "Licences for reference images", body: ["A reference image can guide a generation only if its licence allows commercial use and hasn't expired. Images without one appear faded in the picker. Studio warns when a licence expires within 30 days."] },
    ],
  },
  {
    slug: "brand-kits",
    title: "Brand kits",
    summary: "Colours, fonts, voice, words to avoid, and the brand's image style.",
    keywords: "brand kit colours colors fonts voice banned words style disclaimers",
    sections: [
      { heading: "What a kit holds", body: ["Colours, licensed font names, tone of voice, words never to use, required disclaimers, and an image style describing the look of your images."] },
      { heading: "Words never to use", body: ["Briefs warn about them, and image requests that contain them are blocked before anything is charged."] },
      { heading: "Brand style in images", body: ["In projects using the kit, the image style and colours are added to your description. The Create form shows exactly what's added; you can switch it off for a job, and the approval step repeats it."] },
    ],
  },
  {
    slug: "notifications",
    title: "Notifications, summaries and quiet hours",
    summary: "Email, push and in-app notifications, and how to get fewer of them.",
    keywords: "notification email push summary digest quiet hours unsubscribe inbox",
    sections: [
      { heading: "Choose how you hear", body: ["In My work → Notification settings you choose which events you're told about by email and by push, for each workspace. Notification emails include a link to stop them."] },
      { heading: "Instant or a summary", body: ["Emails can arrive as they happen, or be gathered into a daily or weekly summary."] },
      { heading: "Quiet hours", body: ["Set hours, and optionally weekends, when nothing is sent. Anything held is sent when quiet hours end."] },
    ],
  },
  {
    slug: "deleting",
    title: "Deleting a workspace or your account",
    summary: `A ${days(DELETION_GRACE_DAYS)} undo for workspaces, and what account deletion removes.`,
    keywords: "delete deletion erase remove account workspace data privacy gdpr undo restore export",
    sections: [
      { heading: "Before you delete", body: ["Owners can download a copy of a workspace's data from Settings first."] },
      { heading: "Deleting a workspace", body: [`An owner deletes a workspace from Settings by typing its name. It locks straight away, every owner is emailed, and any owner can restore it from Your workspaces for ${days(DELETION_GRACE_DAYS)}. After that it's erased. Purchase records are kept for billing without names or emails. Unused credits are lost.`] },
      { heading: "Deleting your account", body: ["From Your account, type your email to confirm. You leave every workspace, your comments are deleted, and your name and email are removed from your workspaces' records. If you're the only owner of a workspace, add another owner or delete the workspace first."] },
    ],
  },
];

export const getArticle = (slug) => HELP_ARTICLES.find((a) => a.slug === slug) ?? null;

/** Articles matching every word of the query, best first: title, then summary, then keywords and text. */
export function searchArticles(query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return HELP_ARTICLES;
  const scored = HELP_ARTICLES.map((a) => {
    const fields = [a.title, a.summary, `${a.keywords} ${a.sections.flatMap((s) => [s.heading, ...s.body]).join(" ")}`].map((f) => f.toLowerCase());
    let score = 0;
    for (const w of words) {
      const hit = fields.findIndex((f) => f.includes(w));
      if (hit < 0) return null;
      score += 3 - hit;
    }
    return { a, score };
  }).filter(Boolean);
  return scored.sort((x, y) => y.score - x.score).map((x) => x.a);
}
