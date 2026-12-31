import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, History, LineChart, Loader2, Plus, Siren, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { EscalationDigestSettings } from "@/components/studio/EscalationDigest";
import { EmptyState, ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ESCALATION_LIMITS, ESCALATION_TRIGGERS, RECIPIENT_GROUPS, checkRules, describeRule, newRuleId } from "@/lib/escalation";
import { getEscalationRules, previewEscalationRules, saveEscalationRules } from "@/lib/escalation-fns";
import { workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/escalations")({ component: EscalationsPage });

const STARTERS = [
  { name: "Overdue tasks", trigger: "task_overdue", after: 2, notify: { owners: true, admins: true, creator: false, members: [] } },
  { name: "Nobody assigned", trigger: "task_unassigned", after: 2, notify: { owners: false, admins: true, creator: true, members: [] } },
];
const blank = (start = STARTERS[0]) => ({ id: newRuleId(), enabled: true, ...structuredClone(start) });

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function EscalationsPage() {
  const { tenantId } = Route.useParams();
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const canManage = ws && (ws.role === "owner" || ws.role === "admin");
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["ws", tenantId, "escalations"], queryFn: () => getEscalationRules({ data: { tenantId } }), enabled: Boolean(canManage) });
  if (!ws) return <Loading />;
  if (!canManage) return <EmptyState icon={Siren} title="For owners and admins" description="Only this workspace's owners and admins can set escalation rules." />;
  return (
    <div className="max-w-4xl">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to="/w/$tenantId/settings" params={{ tenantId }}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />Settings</Link></Button>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm"><Link to="/w/$tenantId/escalation-analytics" params={{ tenantId }}><LineChart className="mr-1 h-4 w-4" aria-hidden />Analytics</Link></Button>
          <Button asChild variant="outline" size="sm"><Link to="/w/$tenantId/escalation-history" params={{ tenantId }}><History className="mr-1 h-4 w-4" aria-hidden />History</Link></Button>
        </div>
      </div>
      <PageHeader title="Escalation rules" description="When a task waits too long, tell the people who can unblock it. Checked every 15 minutes; each rule tells people about a task once per due date, in one notification that lists everything flagged for them." />
      <EscalationDigestSettings tenantId={tenantId} />
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <Editor tenantId={tenantId} saved={data.rules} people={data.people} />}
    </div>
  );
}

function Editor({ tenantId, saved, people }) {
  const [rules, setRules] = useState(saved);
  const queryClient = useQueryClient();
  const problems = checkRules(rules, people.map((p) => p.email));
  const dirty = JSON.stringify(rules) !== JSON.stringify(saved);
  const debounced = useDebounced(rules, 400);
  const preview = useQuery({
    queryKey: ["ws", tenantId, "escalation-preview", JSON.stringify(debounced)],
    queryFn: () => previewEscalationRules({ data: { tenantId, rules: debounced } }),
    enabled: debounced.length > 0,
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: () => saveEscalationRules({ data: { tenantId, rules } }),
    onSuccess: async (r) => { setRules(r.rules); await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "escalations"] }); toast.success("Escalation rules saved. The next check is within 15 minutes."); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const update = (id, patch) => setRules((list) => list.map((r) => (r.id === id ? { ...r, ...patch, notify: { ...r.notify, ...(patch.notify ?? {}) } } : r)));

  return (
    <div className="space-y-4">
      {!rules.length && (
        <Card className="p-6 text-center">
          <Siren className="mx-auto mb-2 h-6 w-6 text-muted-foreground" aria-hidden />
          <h2 className="font-medium">No escalation rules yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Start from one of these and change it to suit you.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {STARTERS.map((s) => <Button key={s.name} variant="outline" onClick={() => setRules([blank(s)])}><Plus className="mr-1 h-4 w-4" aria-hidden />{describeRule({ id: "starter00", ...s })}</Button>)}
          </div>
        </Card>
      )}

      {rules.map((r, i) => (
        <RuleCard key={r.id} n={i + 1} rule={r} people={people} problems={problems[r.id]} count={preview.data?.counts?.[r.id]} counting={preview.isFetching}
          onChange={(patch) => update(r.id, patch)} onRemove={() => setRules((list) => list.filter((x) => x.id !== r.id))} />
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={rules.length >= ESCALATION_LIMITS.rules} onClick={() => setRules((list) => [...list, blank(STARTERS[list.length % 2])])}><Plus className="mr-1 h-4 w-4" aria-hidden />Add a rule</Button>
        <span className="text-xs text-muted-foreground">Up to {ESCALATION_LIMITS.rules} rules.</span>
      </div>

      <p className="text-xs text-muted-foreground">
        People get escalations by email and push according to their own settings (they're listed as "Escalations"), and always in their inbox. They come at once even for people on a summary, and wait during someone's quiet hours. The person a task is assigned to is never told about their own task here; they get due-date reminders. Tasks more than {ESCALATION_LIMITS.lookbackDays} days past their due date, and tasks in archived projects, are left alone. Changes are recorded in the activity log.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!dirty || Object.keys(problems).length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save escalation rules</Button>
        {dirty && <Button variant="ghost" disabled={save.isPending} onClick={() => setRules(saved)}>Discard changes</Button>}
      </div>
    </div>
  );
}

function RuleCard({ n, rule, people, problems, count, counting, onChange, onRemove }) {
  const t = ESCALATION_TRIGGERS[rule.trigger];
  const [filter, setFilter] = useState("");
  const shown = people.filter((p) => p.email.includes(filter.trim().toLowerCase()));
  const toggleMember = (email, on) => onChange({ notify: { members: on ? [...rule.notify.members, email] : rule.notify.members.filter((e) => e !== email) } });
  const unknown = rule.notify.members.filter((e) => !people.some((p) => p.email === e));
  const base = `rule-${rule.id}`;
  return (
    <Card className="space-y-4 p-4" aria-labelledby={`${base}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id={`${base}-title`} className="font-medium">Rule {n}</h2>
          {!rule.enabled && <Badge variant="secondary">Off</Badge>}
          {problems && <Badge variant="destructive">Needs a fix</Badge>}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2"><Switch id={`${base}-on`} checked={rule.enabled} onCheckedChange={(v) => onChange({ enabled: v })} /><Label htmlFor={`${base}-on`}>On</Label></div>
          <Button type="button" size="sm" variant="ghost" className="h-8 text-destructive" onClick={onRemove} aria-label={`Delete rule ${n}`}><Trash2 className="h-4 w-4" aria-hidden /></Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-[1fr_1.4fr_10rem]">
        <div className="space-y-1.5">
          <Label htmlFor={`${base}-name`}>Name (optional)</Label>
          <Input id={`${base}-name`} maxLength={ESCALATION_LIMITS.name} value={rule.name} placeholder="Shown in the notification" onChange={(e) => onChange({ name: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${base}-when`}>When</Label>
          <Select value={rule.trigger} onValueChange={(v) => onChange({ trigger: v, after: ESCALATION_TRIGGERS[v].default })}>
            <SelectTrigger id={`${base}-when`}><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(ESCALATION_TRIGGERS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${base}-after`}>{t.unit[0].toUpperCase() + t.unit.slice(1)}</Label>
          <Input id={`${base}-after`} type="number" inputMode="numeric" min={t.min} max={t.max} value={Number.isFinite(rule.after) ? rule.after : ""}
            onChange={(e) => onChange({ after: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) })} />
        </div>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">{t.help} Between {t.min} and {t.max}.</p>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Notify</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {Object.entries(RECIPIENT_GROUPS).map(([k, label]) => (
            <div key={k} className="flex items-center gap-2"><Checkbox id={`${base}-${k}`} checked={rule.notify[k]} onCheckedChange={(v) => onChange({ notify: { [k]: v === true } })} /><Label htmlFor={`${base}-${k}`} className="font-normal">{label}</Label></div>
          ))}
        </div>
        <details className="rounded-lg border border-border px-3 py-2" open={rule.notify.members.length > 0 || undefined}>
          <summary className="cursor-pointer text-sm">Specific people {rule.notify.members.length > 0 && <span className="text-muted-foreground">({rule.notify.members.length} chosen)</span>}</summary>
          <div className="mt-2 space-y-2">
            {people.length > 8 && <Input aria-label="Find a member" placeholder="Find a member" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8" />}
            <ul className="max-h-48 space-y-1 overflow-auto">
              {shown.map((p) => (
                <li key={p.email} className="flex items-center gap-2">
                  <Checkbox id={`${base}-m-${p.email}`} checked={rule.notify.members.includes(p.email)} disabled={!rule.notify.members.includes(p.email) && rule.notify.members.length >= ESCALATION_LIMITS.members} onCheckedChange={(v) => toggleMember(p.email, v === true)} />
                  <Label htmlFor={`${base}-m-${p.email}`} className="font-normal">{p.email} <span className="text-xs text-muted-foreground">{p.role}</span></Label>
                </li>
              ))}
              {unknown.map((e) => (
                <li key={e} className="flex items-center gap-2 text-sm text-destructive">No longer a member: {e}<Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => toggleMember(e, false)}>Remove</Button></li>
              ))}
            </ul>
          </div>
        </details>
      </fieldset>

      {!problems && <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
        <p>{describeRule(rule)}</p>
        {!problems && count && (
          <p className="mt-0.5 text-muted-foreground">
            {counting && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />}
            Right now: {count.tasks === 0 ? "no tasks match." : `${count.tasks} ${count.tasks === 1 ? "task matches" : "tasks match"}, reaching ${count.people} ${count.people === 1 ? "person" : "people"}.`}
            {count.nobody > 0 && ` ${count.nobody} of them would reach nobody (for example, the only person chosen is the assignee).`}
            {!rule.enabled && " The rule is off, so nothing is sent."}
          </p>
        )}
      </div>}
      {problems && <ul role="alert" className="space-y-1 text-sm text-destructive">{problems.map((m) => <li key={m}>{m}</li>)}</ul>}
    </Card>
  );
}
