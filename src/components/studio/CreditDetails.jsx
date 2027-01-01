import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BadgeCheck, Calculator, FolderKanban, Gift, HardDrive, ShoppingBag, Timer } from "lucide-react";
import { formatCredits, formatDate } from "@/components/studio/parts";
import { Progress } from "@/components/ui/progress";
import { formatMoney } from "@/lib/billing";
import { formatBytes } from "@/lib/credit-summary";
import { getCreditDetails } from "@/lib/credit-details-fns";

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function TypeCard({ icon: Icon, label, total, note }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4" aria-hidden /> {label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{formatCredits(total)}</div>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

/** Section 24: credits by type and expiry, plan and next payment, what the credits can make, storage, and spend by project. */
export function CreditDetails({ tenantId }) {
  const { data } = useQuery({ queryKey: ["credit-details", tenantId], queryFn: () => getCreditDetails({ data: { tenantId } }) });
  if (!data) return null;
  const { credits, plan, calculator, storage, projects } = data;
  const now = Date.now();
  return (
    <div className="mt-8 space-y-8">
      {credits && (
        <section aria-labelledby="types-h">
          <h2 id="types-h" className="mb-3 font-medium">Your credits by type</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <TypeCard icon={Timer} label="Plan credits" total={credits.plan.total} note={credits.plan.expires_at ? `${formatCredits(credits.plan.expiring)} expire ${formatDate(credits.plan.expires_at)}. They don't roll over.` : "Added each month of your plan."} />
            <TypeCard icon={Gift} label="Free credits" total={credits.free.total} note={credits.free.expires_at ? `${formatCredits(credits.free.expiring)} expire ${formatDate(credits.free.expires_at)}.` : credits.free.total ? "No end date." : "Given once, to new accounts."} />
            <TypeCard icon={ShoppingBag} label="Bought credits" total={credits.bought} note="Never expire." />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Studio spends the credits that expire soonest first.</p>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="plan-h" className="rounded-xl border border-border p-5">
          <h2 id="plan-h" className="flex items-center gap-2 font-medium"><BadgeCheck className="h-4 w-4" aria-hidden /> Plan</h2>
          {plan ? (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-muted-foreground">Current plan</dt><dd className="font-medium">{plan.name}</dd></div>
              <div><dt className="text-muted-foreground">Price</dt><dd>{formatMoney(plan.amount_minor)} / {plan.interval === "year" ? "year" : "month"}</dd></div>
              <div><dt className="text-muted-foreground">Next credits</dt><dd>{plan.next_credits_at ? `${formatCredits(plan.monthly_credits)} on ${formatDate(plan.next_credits_at)}` : "Once the next payment is confirmed"}</dd></div>
              <div>
                <dt className="text-muted-foreground">{plan.ends_at ? "Ends" : "Next payment"}</dt>
                <dd>{plan.ends_at ? formatDate(plan.ends_at) : plan.renews_at && Date.parse(plan.renews_at) > now ? `${formatMoney(plan.amount_minor)} on ${formatDate(plan.renews_at)}` : "Waiting for the renewal payment"}</dd>
              </div>
            </dl>
          ) : <p className="mt-2 text-sm text-muted-foreground">No plan. A plan adds credits every month and costs less per credit than packs.</p>}
          <Link to="/w/$tenantId/plan" params={{ tenantId }} className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">{plan ? "Upgrade, downgrade or cancel" : "See plans"}</Link>
        </section>

        {calculator && calculator.length > 0 && (
          <section aria-labelledby="calc-h" className="rounded-xl border border-border p-5">
            <h2 id="calc-h" className="flex items-center gap-2 font-medium"><Calculator className="h-4 w-4" aria-hidden /> What your credits can make</h2>
            <p className="mt-1 text-xs text-muted-foreground">With the credits available now, at today's prices. The price of each job is shown before it runs.</p>
            <ul className="mt-3 space-y-2 text-sm">
              {calculator.map((c) => (
                <li key={c.id} className="flex justify-between gap-2">
                  <span>{c.label}</span>
                  <span className="tabular-nums"><strong>{c.unit_label === "100 characters" ? plural(c.count * 100, "character") : plural(c.count, c.unit_label)}</strong> <span className="text-muted-foreground">({formatCredits(c.credits_per_unit)} per {c.unit_label})</span></span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {storage && (
          <section aria-labelledby="storage-h" className="rounded-xl border border-border p-5">
            <h2 id="storage-h" className="flex items-center gap-2 font-medium"><HardDrive className="h-4 w-4" aria-hidden /> Storage</h2>
            <p className="mt-2 text-sm">{formatBytes(storage.bytes)} used{storage.limit_bytes ? ` of ${formatBytes(storage.limit_bytes)}` : ""}</p>
            {storage.percent != null && <Progress className="mt-2" value={storage.percent} aria-label={`${storage.percent}% of storage used`} />}
          </section>
        )}
        {projects && (
          <section aria-labelledby="proj-h" className="rounded-xl border border-border p-5">
            <h2 id="proj-h" className="flex items-center gap-2 font-medium"><FolderKanban className="h-4 w-4" aria-hidden /> Spent this month, by project</h2>
            {projects.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nothing spent yet this month.</p> : (
              <ul className="mt-3 space-y-2 text-sm">
                {projects.slice(0, 8).map((p) => (
                  <li key={p.project_id} className="flex justify-between gap-2"><span>{p.name}</span><span className="tabular-nums">{formatCredits(p.credits)} <span className="text-muted-foreground">· {plural(p.jobs, "job")}</span></span></li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
