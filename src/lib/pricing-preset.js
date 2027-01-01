// The owner's pricing document (v2.1, 31 December 2026), Sections 3, 9 and 15, as a starting set of
// plans and credit packs. An admin adds them as drafts and switches each one on, which runs the margin
// checks. Nothing here is live until then, and every value stays editable.
//
// Left out on purpose:
// - Free plan: it's the 100 one-time introductory credits (Settings for free credits), not a plan.
// - Enterprise plan: custom prices, sold by contact, not online.
// Annual prices (Section 16) are filled in but switched off (yearly_enabled: false). At the document's
// monthly credits they only just meet the 60% target, leaving almost nothing for storage, hosting and
// support, so the owner chooses a smaller discount, fewer yearly credits or a lower yearly target before
// switching them on.
// - Plan features Studio doesn't have yet (AI Creative Director, character consistency, music, dubbing,
//   storyboarding and others) are not listed on plan cards, so nothing is promised before it exists.

const common = ["Images, videos and voice-overs at the credit prices shown before each job", "Brand kits, review links and the ad builder"];

export const PRESET_PLANS = [
  { name: "Starter", description: "For getting started.", included_credits: 3000, monthly_price: 9.99, yearly_price: 99.9, yearly_enabled: false, margin_target: 0.6, sort_order: 10, limits: { storage_gb: 5, seats: 1 }, features: { a: common[0], b: common[1] } },
  { name: "Creator", description: "For regular creators.", included_credits: 6000, monthly_price: 19.99, yearly_price: 199.9, yearly_enabled: false, margin_target: 0.6, sort_order: 20, limits: { storage_gb: 20, seats: 1 }, features: { a: common[0], b: common[1] } },
  { name: "Professional", description: "For professional production.", included_credits: 12000, monthly_price: 39.99, yearly_price: 399.9, yearly_enabled: false, margin_target: 0.6, sort_order: 30, limits: { storage_gb: 50, seats: 1 }, features: { a: common[0], b: common[1] } },
  { name: "Studio", description: "For teams and agencies. One shared credit pool for the workspace.", included_credits: 24000, monthly_price: 79.99, yearly_price: 799.9, yearly_enabled: false, margin_target: 0.6, sort_order: 40, limits: { storage_gb: 100, seats: 5 }, features: { a: common[0], b: common[1], c: "Up to 5 team members sharing the workspace's credits", d: "Credit limits per member" } },
];

/** Section 16, for reference only: not applied. */
export const DOCUMENT_ANNUAL_PRICES = { Starter: 99.9, Creator: 199.9, Professional: 399.9, Studio: 799.9 };

const pack = (name, credits, dollars, sort_order, description = "") => ({ name, credits, price_minor: Math.round(dollars * 100), currency: "usd", sort_order, description });

export const PRESET_PACKS = [
  pack("Mini", 1000, 4.99, 10),
  pack("Basic", 2500, 9.99, 20),
  pack("Plus", 5000, 19.99, 30),
  pack("Power", 10000, 39.99, 40),
  pack("Agency", 25000, 99.99, 50),
  // Section 15 (v2.1): renamed from "Enterprise" so it isn't mistaken for the Enterprise plan.
  pack("Max", 50000, 199.99, 60),
  // Section 15 (v2.1): optional volume prices. Stay drafts until an admin approves them.
  pack("Power (volume price)", 10000, 34.99, 41, "Alternative volume price from the pricing document. Approve before switching on, and retire the standard Power pack."),
  pack("Agency (volume price)", 25000, 84.99, 51, "Alternative volume price from the pricing document. Approve before switching on, and retire the standard Agency pack."),
  pack("Max (volume price)", 50000, 169.99, 61, "Alternative volume price from the pricing document. Approve before switching on, and retire the standard Max pack."),
];
