// What a buyer is shown and agrees to before paying (legal framework, Phase 7). Pure: the same lines are
// built in the review dialog and again on the server, which records their SHA-256 with the purchase and
// refuses a checkout if what was shown no longer matches (a price changed in between).
import { formatMoney } from "@/lib/billing";
import { TAX_DISCLOSURE } from "@/lib/tax";

const LINKS = { terms: { title: "Terms of Service", href: "/terms-of-service" }, refunds: { title: "Refund and Cancellation Policy", href: "/refund-policy" }, privacy: { title: "Privacy Policy", href: "/privacy" } };
const credits = (n) => Number(n).toLocaleString("en-US");

function refundLine(published) {
  return published.includes("refunds")
    ? "Refunds and cancellations follow the Refund and Cancellation Policy."
    : "Refund requests are reviewed one by one: you can send one from the Credits page.";
}

/** The agreement line, naming only documents that are published after counsel review. */
export function agreementLabel(published, renews = true) {
  const named = ["terms", "refunds"].filter((k) => published.includes(k)).map((k) => `the ${LINKS[k].title}`);
  return named.length ? `I agree to ${named.join(" and ")}, and to the purchase terms above.` : `I agree to the price${renews ? ", renewal" : ""} and purchase terms above.`;
}

/** Links shown with every checkout: published documents, plus the privacy policy (always live). */
export const checkoutLinks = (published) => [...["terms", "refunds"].filter((k) => published.includes(k)), "privacy"].map((k) => LINKS[k]);

export function packTerms(pack, published = []) {
  const price = formatMoney(pack.price_minor, pack.currency);
  const cur = String(pack.currency ?? "usd").toUpperCase();
  return {
    title: `${credits(pack.credits)} credits (${pack.name})`,
    lines: [
      `You're buying ${credits(pack.credits)} Advarix Studio credits (${pack.name}) in one payment. It doesn't renew.`,
      `Price ${price} ${cur}. ${TAX_DISCLOSURE} Total ${price} ${cur}.`,
      "Credits bought in packs don't expire. Studio shows the price of each job in credits before it runs.",
      refundLine(published),
    ],
    agreement: agreementLabel(published, false),
  };
}

export function planTerms({ plan, interval, amountMinor, monthlyCredits }, published = []) {
  const price = formatMoney(amountMinor, "usd");
  const every = interval === "year" ? "year" : "month";
  return {
    title: `${plan.name} plan (${interval === "year" ? "yearly" : "monthly"})`,
    lines: [
      `You're subscribing to the ${plan.name} plan: ${credits(monthlyCredits)} credits added at the start of each month of the plan.`,
      `Price ${price} USD every ${every}. ${TAX_DISCLOSURE} Total today ${price} USD.`,
      `It renews automatically every ${every} at the same price until you cancel. You can cancel at any time on the Plan page; the plan then stays active until the end of the ${every} you've paid for.`,
      "Plan credits expire at the end of each month of the plan; unused plan credits don't roll over.",
      refundLine(published),
    ],
    agreement: agreementLabel(published),
  };
}

/** The exact text agreed to, hashed and stored with the purchase. */
export const termsText = (t) => [t.title, ...t.lines, t.agreement].join("\n");
