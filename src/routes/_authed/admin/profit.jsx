import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, OctagonAlert, Pause, Play, Settings2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { MarginCell } from "@/components/studio/MarginCell";
import { ErrorState, Loading, PageHeader, formatCredits, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FAILURE_LABELS } from "@/lib/failures";
import { getProfitReport, saveProfitSettings, setModelPaused } from "@/lib/profit-fns";
import { useStaff } from "@/lib/useStaff";

export const Route = createFileRoute("/_authed/admin/profit")({
  head: () => ({ meta: [{ title: "Profit report · Advarix Studio admin" }] }),
  component: ProfitReport,
});

const PERIOD_LABELS = { "7d": "7 days", "30d": "30 days", "90d": "90 days" };
const money = (v, digits = 2) => (v == null ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
const unitCost = (v) => (v == null ? "—" : `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}`);
const pct = (v) => (v == null ? "—" : `${Math.floor(v * 100)}%`);
const stamp = (iso) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

function ProfitReport() {
  const { can, pending } = useStaff();
  const allowed = can("pricing.view");
  const [period, setPeriod] = useState("30d");
  const { data, error, isPending, refetch, isFetching } = useQuery({ queryKey: ["admin", "profit", period], queryFn: () => getProfitReport({ data: { period } }), enabled: allowed });
  const [pausing, setPausing] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Profit report"
          description="Revenue from Studio's payment records and costs from the credit ledger. Failed jobs are never charged to customers; what they cost Studio is counted here."
        />
        {pending ? <Loading /> : !allowed ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and finance staff can see the profit report.</p>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Period" className="inline-flex rounded-lg border border-border p-1">
                {Object.entries(PERIOD_LABELS).map(([k, label]) => (
                  <Button key={k} size="sm" variant={period === k ? "secondary" : "ghost"} aria-pressed={period === k} onClick={() => setPeriod(k)}>Last {label}</Button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                {data?.report && <span>As of {stamp(data.report.asOf)}{isFetching ? " · updating…" : ""}</span>}
                {data?.canEdit && <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}><Settings2 className="mr-1.5 h-4 w-4" /> Alert settings</Button>}
              </div>
            </div>
            {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.offline ? (
              <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Billing isn't connected yet, so there's nothing to report. Connect the credit ledger first (Admin &gt; Setup status).</p>
            ) : (
              <Report data={data} onPause={setPausing} />
            )}
          </>
        )}
      </main>
      {pausing && <PauseDialog model={pausing} onClose={() => setPausing(null)} />}
      {settingsOpen && data?.settings && <SettingsDialog settings={data.settings} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

function Tile({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Section({ id, title, note, children }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-1 font-medium">{title}</h2>
      {note && <p className="mb-3 text-sm text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}

function Table({ head, children, empty, label }) {
  if (empty) return <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{empty}</p>;
  // Focusable and named, so the table can be scrolled sideways from the keyboard on small screens.
  return (
    <div className="overflow-x-auto rounded-xl border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-sm">
        <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>{head.map((h, i) => <th key={h || i} scope="col" className={`px-4 py-3 font-medium ${i > 0 && h ? "text-right" : ""}`}>{h || <span className="sr-only">Actions</span>}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border tabular-nums">{children}</tbody>
      </table>
    </div>
  );
}

const td = "px-4 py-3 text-right";

function Report({ data, onPause }) {
  const { report: r, settings, paused, canEdit } = data;
  const t = r.totals;
  const floor = settings.marginFloor;
  return (
    <div className="space-y-8">
      {r.alerts.length > 0 && (
        <section aria-labelledby="alerts-h" className="rounded-xl border border-border p-4">
          <h2 id="alerts-h" className="mb-2 flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 text-destructive" aria-hidden /> Needs attention</h2>
          <ul className="space-y-1 text-sm">
            {r.alerts.map((a) => (
              <li key={a.key} className="flex items-start gap-2">
                <Badge variant={a.severity === "critical" ? "destructive" : "secondary"} className="mt-0.5 shrink-0">{a.severity === "critical" ? "Losing money" : "Below target"}</Badge>
                <span>{a.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Section id="summary-h" title="Summary" note={`Last ${r.days} days. Plan revenue is each live plan's monthly price spread over the period; packs count when paid, less refunds. Payment fees are estimated at the card rates in the pricing document.`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label="Monthly recurring revenue" value={money(t.mrrUsd)} hint={`Annual run rate ${money(t.arrUsd, 0)}`} />
          <Tile label="Revenue in period" value={money(t.revenueUsd)} hint={`Plans ${money(t.subscriptionUsd)} · packs ${money(t.packUsd)}`} />
          <Tile label="Gross profit" value={money(t.grossProfitUsd)} hint={`Margin ${pct(t.grossMargin)} (target ${pct(floor)})`} />
          <Tile label="Revenue per paying workspace" value={money(t.revenuePerCustomerUsd)} hint={`${t.payingCustomers} paying`} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label="AI provider costs" value={money(t.providerUsd)} hint={`Failed jobs ${money(t.failedUsd)}`} />
          <Tile label="Payment fees (estimated)" value={money(t.feesUsd)} />
          <Tile label="Running costs" value={money(t.infraUsd)} hint={settings.infraMonthlyUsd ? `${money(settings.infraMonthlyUsd)} a month, set in Alert settings` : "Not set: add them in Alert settings"} />
          <Tile label="Credits customers hold" value={formatCredits(t.liabilityCredits)} hint={t.liabilityUsd != null ? `At least ${money(t.liabilityUsd)} of work owed` : "Work Studio still owes"} />
        </div>
        {data.partial && <p className="mt-2 text-xs text-destructive">There are more than 5,000 plan or pack payments, so revenue here is incomplete until the report is updated to read them all.</p>}
        {t.otherCurrency > 0 && <p className="mt-2 text-xs text-muted-foreground">{t.otherCurrency} payment{t.otherCurrency === 1 ? " is" : "s are"} in another currency and left out of these totals.</p>}
      </Section>

      <Section id="units-h" title="Unit costs">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label="Cost per image" value={unitCost(t.costPerImageUsd)} />
          <Tile label="Cost per video second" value={unitCost(t.costPerVideoSecondUsd)} />
          <Tile label="Cost per delivered job" value={unitCost(t.costPerDeliveredJobUsd)} hint="Includes what failed jobs cost" />
          <Tile label="Credits used" value={formatCredits(t.credits)} hint={`${formatCredits(t.delivered)} jobs delivered`} />
        </div>
      </Section>

      <Section id="models-h" title="By model" note="Revenue is the credits used, valued at the lowest price a customer pays per credit, so these margins are the worst case. Pausing a model stops new jobs at once; jobs already approved finish.">
        <Table label="Costs and margins by model" head={["Model", "Delivered", "Failed", "Blocked", "Cost", "Failed cost", "Revenue", "Margin", ""]} empty={r.models.length === 0 && "No jobs in this period."}>
          {r.models.map((m) => {
            const isPaused = paused.includes(m.id);
            return (
              <tr key={m.id}>
                <td className="px-4 py-3"><div className="font-medium">{m.name}</div>{isPaused && <Badge variant="destructive" className="mt-1">Paused</Badge>}</td>
                <td className={td}>{formatCredits(m.delivered)}</td>
                <td className={td}>{formatCredits(m.failed)}</td>
                <td className={td}>{formatCredits(m.blocked)}</td>
                <td className={td}>{money(m.costUsd)}</td>
                <td className={td}>{money(m.failedCostUsd)}</td>
                <td className={td}>{money(m.revenueUsd)}</td>
                <td className={td}><MarginCell value={m.margin} target={floor} /></td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {canEdit && (isPaused
                    ? <Button size="sm" variant="outline" onClick={() => onPause({ ...m, paused: true })}><Play className="mr-1 h-3.5 w-3.5" /> Resume</Button>
                    : <Button size="sm" variant="outline" onClick={() => onPause({ ...m, paused: false })}><Pause className="mr-1 h-3.5 w-3.5" /> Pause</Button>)}
                </td>
              </tr>
            );
          })}
        </Table>
      </Section>

      <Section id="plans-h" title="By plan" note="Plan revenue against what its workspaces' jobs cost. Credit pack revenue is in the customer table.">
        <Table label="Costs and margins by plan" head={["Plan", "Workspaces", "Plan revenue", "Cost", "Margin"]} empty={r.subscriptions.length === 0 && "No plans or usage in this period."}>
          {r.subscriptions.map((p) => (
            <tr key={p.name}>
              <td className="px-4 py-3 font-medium">{p.name}</td>
              <td className={td}>{p.workspaces}</td>
              <td className={td}>{money(p.revenueUsd)}</td>
              <td className={td}>{money(p.costUsd)}</td>
              <td className={td}><MarginCell value={p.margin} target={floor} /></td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section id="customers-h" title="By workspace" note="Least profitable first (up to 50).">
        <Table label="Costs and margins by workspace" head={["Workspace", "Plan", "Revenue", "Cost", "Profit", "Margin"]} empty={r.customers.length === 0 && "No paying or active workspaces in this period."}>
          {r.customers.map((c) => (
            <tr key={c.id}>
              <td className="px-4 py-3 font-medium">{c.name}</td>
              <td className="px-4 py-3 text-right text-muted-foreground">{c.plan ?? "—"}</td>
              <td className={td}>{money(c.revenueUsd)}</td>
              <td className={td}>{money(c.costUsd)}</td>
              <td className={`${td} ${c.profitUsd < 0 ? "text-destructive" : ""}`}>{money(c.profitUsd)}</td>
              <td className={td}><MarginCell value={c.margin} target={floor} /></td>
            </tr>
          ))}
        </Table>
      </Section>

      <div className="grid gap-8 lg:grid-cols-2">
        <Section id="projects-h" title="Most expensive projects">
          <Table label="Projects by cost" head={["Project", "Jobs", "Cost"]} empty={r.projects.length === 0 && "No project costs in this period."}>
            {r.projects.slice(0, 10).map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3"><div className="font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.tenant}</div></td>
                <td className={td}>{formatCredits(p.delivered)}</td>
                <td className={td}>{money(p.costUsd)}</td>
              </tr>
            ))}
          </Table>
        </Section>
        <Section id="failures-h" title="Failed jobs" note="Customers weren't charged for any of these. Cost is what providers charged Studio anyway.">
          <Table label="Failed jobs by reason" head={["Why", "Jobs", "Cost to Studio"]} empty={r.failures.length === 0 && "No failed jobs in this period."}>
            {r.failures.map((f) => (
              <tr key={f.kind}>
                <td className="px-4 py-3">{FAILURE_LABELS[f.kind] ?? f.kind}</td>
                <td className={td}>{formatCredits(f.jobs)}</td>
                <td className={td}>{money(f.costUsd)}</td>
              </tr>
            ))}
          </Table>
        </Section>
      </div>

      <Section id="liab-h" title="Credits customers hold now">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label="Bought" value={formatCredits(r.liabilities.purchased)} hint="Never expire" />
          <Tile label="Plan" value={formatCredits(r.liabilities.subscription)} hint="Expire at the end of each month" />
          <Tile label="Free" value={formatCredits(r.liabilities.promotional)} />
          <Tile label="Held for running jobs" value={formatCredits(r.liabilities.reserved)} />
        </div>
      </Section>
    </div>
  );
}

function PauseDialog({ model, onClose }) {
  const resuming = model.paused;
  const [reason, setReason] = useState(resuming ? "Price fixed" : "Losing money at current price");
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => setModelPaused({ data: { modelId: model.id, paused: !resuming, reason } }),
    onSuccess: () => {
      toast.success(resuming ? `${model.name} resumed` : `${model.name} paused`);
      queryClient.invalidateQueries({ queryKey: ["admin", "profit"] });
      onClose();
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{!resuming && <OctagonAlert className="h-5 w-5 text-destructive" aria-hidden />}{resuming ? `Resume ${model.name}?` : `Pause ${model.name}?`}</DialogTitle>
          <DialogDescription>
            {resuming
              ? "Customers can start new jobs with this model again straight away."
              : "New jobs with this model are refused at once, and customers are told it's paused and that they weren't charged. Jobs already approved finish. Change its price on the Model prices page, then resume it."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="pause-reason">Reason (kept in the admin history)</Label>
          <Input id="pause-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={resuming ? "default" : "destructive"} disabled={reason.trim().length < 3 || mutation.isPending} onClick={() => mutation.mutate()}>
            {resuming ? "Resume model" : "Pause model"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({ settings, onClose }) {
  const [form, setForm] = useState({
    margin: String(Math.round(settings.marginFloor * 100)),
    failed: String(Math.round(settings.failedShareMax * 100)),
    infra: String(settings.infraMonthlyUsd ?? 0),
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const queryClient = useQueryClient();
  const margin = Number(form.margin);
  const failed = Number(form.failed);
  const infra = Number(form.infra);
  const valid = form.margin !== "" && margin >= 0 && margin <= 95 && form.failed !== "" && failed >= 0 && failed <= 100 && form.infra !== "" && infra >= 0;
  const mutation = useMutation({
    mutationFn: () => saveProfitSettings({ data: { marginFloor: margin / 100, failedShareMax: failed / 100, infraMonthlyUsd: infra } }),
    onSuccess: () => {
      toast.success("Alert settings saved");
      queryClient.invalidateQueries({ queryKey: ["admin", "profit"] });
      onClose();
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Alert settings</DialogTitle>
          <DialogDescription>Alerts show on this page and are emailed once a day to the addresses in ADMIN_ALERT_EMAILS, from the last 24 hours' figures.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="floor">Alert when a margin is below (%)</Label>
            <Input id="floor" type="number" min={0} max={95} value={form.margin} onChange={set("margin")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="failed-share">Alert when failed jobs cost more than this share of provider spend (%)</Label>
            <Input id="failed-share" type="number" min={0} max={100} value={form.failed} onChange={set("failed")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="infra">Running costs per month (US$)</Label>
            <Input id="infra" type="number" min={0} step="0.01" value={form.infra} onChange={set("infra")} aria-describedby="infra-hint" />
            <p id="infra-hint" className="text-xs text-muted-foreground">Hosting, storage, email and other costs that aren't AI providers. Used in gross profit.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
