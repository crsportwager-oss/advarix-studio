import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Archive, Building2, Pencil, Plus, PlugZap, UsersRound, Wallet } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, PageHeader, ROLE_LABELS, formatCredits, formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { archiveTeam, saveTeam, setBudgetLimit, setMemberTeam } from "@/lib/budget-fns";
import { BUDGET_PERIODS, MAX_LIMIT, PERIOD_LABEL, TEAM_NAME_MAX, indexLimits, resetsAt, usage } from "@/lib/budgets";
import { budgetsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/budgets")({
  head: () => ({ meta: [{ title: "Budgets · Advarix Studio" }] }),
  component: BudgetsPage,
});

const BAR = { ok: "bg-primary", near: "bg-amber-400", reached: "bg-destructive" };
const NO_TEAM = "__none";

function UsageBar({ u, className }) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-secondary", className)} role="presentation">
      <div className={cn("h-full rounded-full", BAR[u.state])} style={{ width: `${Math.round(u.ratio * 100)}%` }} />
    </div>
  );
}

/** One limit in a table cell: usage against the limit, or "No limit", with an edit button. */
function LimitCell({ limit, label, onEdit }) {
  const u = usage(limit);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        {u ? (
          <>
            <p className={cn("tabular-nums", u.state === "reached" && "text-destructive")}>{formatCredits(u.used)} <span className="text-muted-foreground">/ {formatCredits(limit.limit_credits)}</span></p>
            <UsageBar u={u} className="mt-1 max-w-36" />
          </>
        ) : <p className="text-muted-foreground">No limit</p>}
      </div>
      {onEdit && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Edit ${label}`} onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></Button>}
    </div>
  );
}

function BudgetsPage() {
  const { tenantId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(budgetsQuery(tenantId));
  const queryClient = useQueryClient();
  const [editLimit, setEditLimit] = useState(null); // { scope, scopeId, period, name, current }
  const [editTeam, setEditTeam] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "budgets"] });

  const moveMember = useMutation({
    mutationFn: ({ membershipId, teamId }) => setMemberTeam({ data: { tenantId, membershipId, teamId } }),
    onSuccess: async () => { await refresh(); toast.success("Team updated"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const archive = useMutation({
    mutationFn: (teamId) => archiveTeam({ data: { tenantId, teamId } }),
    onSuccess: async () => { setArchiving(null); await refresh(); toast.success("Team archived"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <><PageHeader title="Budgets" /><Loading /></>;
  if (error) return <><PageHeader title="Budgets" /><ErrorState error={error} onRetry={refetch} /></>;
  const { teams, members, projects, limits, connected, canSetLimits, canManageTeams } = data;
  const idx = indexLimits(limits);
  const canEdit = canSetLimits && connected;
  const editor = (scope, scopeId, name) => (period) => (canEdit ? () => setEditLimit({ scope, scopeId, period, name, current: idx[`${scope}:${scopeId}`]?.[period] }) : null);
  const teamName = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const capped = projects.filter((p) => p.cap != null);

  return (
    <>
      <PageHeader title="Budgets" description="Spending limits for the workspace, its teams and each member. They're checked on the server every time credits are reserved, so work that would go over a limit doesn't start." />

      {!connected && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <PlugZap className="h-5 w-5 shrink-0 text-primary" />
          <p>Billing isn't connected yet, so limits and usage can't be shown or changed. Nothing can be spent until it is.</p>
        </div>
      )}

      <section aria-labelledby="ws-h" className="mb-10">
        <h2 id="ws-h" className="mb-3 flex items-center gap-2 font-medium"><Building2 className="h-4 w-4" /> Workspace</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {BUDGET_PERIODS.map((period) => {
            const limit = idx[`tenant:${tenantId}`]?.[period];
            const u = usage(limit);
            const edit = editor("tenant", tenantId, "the workspace")(period);
            return (
              <div key={period} className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">{PERIOD_LABEL[period]} limit</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums">{u ? `${formatCredits(u.used)} / ${formatCredits(limit.limit_credits)}` : "No limit"}</p>
                  </div>
                  {edit && <Button size="sm" variant="outline" onClick={edit}>{u ? "Edit" : "Set limit"}</Button>}
                </div>
                {u && (
                  <>
                    <UsageBar u={u} className="mt-4 h-2" />
                    <p className={cn("mt-2 text-xs", u.state === "reached" ? "text-destructive" : "text-muted-foreground")}>
                      {u.state === "reached" ? "Limit reached. " : `${formatCredits(u.left)} credits left. `}
                      {u.reserved > 0 && `${formatCredits(u.reserved)} held for running work. `}Resets {formatDate(resetsAt(period))}.
                    </p>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="teams-h" className="mb-10">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="teams-h" className="flex items-center gap-2 font-medium"><UsersRound className="h-4 w-4" /> Teams</h2>
          {canManageTeams && <Button size="sm" variant="outline" onClick={() => setEditTeam({})}><Plus className="mr-1 h-4 w-4" /> New team</Button>}
        </div>
        {teams.length === 0 ? (
          <EmptyState icon={UsersRound} title="No teams yet" description="Group members into teams to give each team its own daily or monthly limit." action={canManageTeams && <Button onClick={() => setEditTeam({})}>New team</Button>} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Team</th>
                  <th scope="col" className="px-4 py-3 font-medium">Members</th>
                  {BUDGET_PERIODS.map((p) => <th key={p} scope="col" className="px-4 py-3 font-medium">{PERIOD_LABEL[p]}</th>)}
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {teams.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3"><p className="font-medium">{t.name}</p>{t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}</td>
                    <td className="px-4 py-3 tabular-nums">{t.member_count}</td>
                    {BUDGET_PERIODS.map((p) => <td key={p} className="px-4 py-3"><LimitCell limit={idx[`team:${t.id}`]?.[p]} label={`${PERIOD_LABEL[p].toLowerCase()} limit for ${t.name}`} onEdit={editor("team", t.id, t.name)(p)} /></td>)}
                    <td className="px-4 py-3 text-right">
                      {canManageTeams && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" aria-label={`Rename ${t.name}`} onClick={() => setEditTeam(t)}>Rename</Button>
                          <Button size="icon" variant="ghost" aria-label={`Archive ${t.name}`} disabled={!connected} onClick={() => setArchiving(t)}><Archive className="h-4 w-4" /></Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="mem-h" className="mb-10">
        <h2 id="mem-h" className="mb-3 font-medium">Members</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Member</th>
                <th scope="col" className="px-4 py-3 font-medium">Team</th>
                {BUDGET_PERIODS.map((p) => <th key={p} scope="col" className="px-4 py-3 font-medium">{PERIOD_LABEL[p]}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {members.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3"><p className="font-medium">{m.email}{m.email === data.me && <span className="text-muted-foreground"> (you)</span>}</p><p className="text-xs text-muted-foreground">{ROLE_LABELS[m.role] ?? m.role}</p></td>
                  <td className="px-4 py-3">
                    {canManageTeams && connected && teams.length > 0 ? (
                      <Select value={m.team_id ?? NO_TEAM} disabled={moveMember.isPending} onValueChange={(v) => moveMember.mutate({ membershipId: m.id, teamId: v === NO_TEAM ? null : v })}>
                        <SelectTrigger className="h-9 w-44" aria-label={`Team for ${m.email}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_TEAM}>No team</SelectItem>
                          {teams.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    ) : <span className={cn(!m.team_id && "text-muted-foreground")}>{teamName[m.team_id] ?? "No team"}</span>}
                  </td>
                  {BUDGET_PERIODS.map((p) => <td key={p} className="px-4 py-3"><LimitCell limit={idx[`user:${m.email}`]?.[p]} label={`${PERIOD_LABEL[p].toLowerCase()} limit for ${m.email}`} onEdit={editor("user", m.email, m.email)(p)} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="proj-h" className="mb-6">
        <h2 id="proj-h" className="mb-1 flex items-center gap-2 font-medium"><Wallet className="h-4 w-4" /> Project spending caps</h2>
        <p className="mb-3 text-sm text-muted-foreground">Each project's total cap is set by an owner or admin in the project's settings.</p>
        {capped.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted-foreground">No project has a spending cap.</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border text-sm">
            {capped.map((p) => {
              const limit = idx[`project:${p.id}`]?.lifetime;
              const u = usage(limit);
              return (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: p.id }} className="font-medium hover:text-primary">{p.name}</Link>
                  <div className="w-56">
                    <p className="text-right tabular-nums">{u ? `${formatCredits(u.used)} / ` : ""}{formatCredits(p.cap)} credits</p>
                    {u && <UsageBar u={u} className="mt-1" />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>Every limit that applies must have room: the workspace, the member's team, the member and the project. Credits held for work in progress count until the work finishes; anything not used is released.</p>
        <p>Daily limits reset at midnight UTC and monthly limits on the 1st (UTC). A new limit counts what was already spent this period. {!canSetLimits && "Only owners, admins and billing members can change limits."}</p>
      </div>

      {editLimit && <LimitDialog tenantId={tenantId} target={editLimit} onClose={() => setEditLimit(null)} onSaved={refresh} />}
      {editTeam && <TeamDialog tenantId={tenantId} team={editTeam} onClose={() => setEditTeam(null)} onSaved={refresh} />}
      {archiving && (
        <Dialog open onOpenChange={(o) => !o && setArchiving(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Archive {archiving.name}?</DialogTitle>
              <DialogDescription>Its limits are removed and its {archiving.member_count} member{archiving.member_count === 1 ? "" : "s"} leave the team. Workspace and member limits still apply.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="mt-4 gap-2">
              <Button variant="ghost" onClick={() => setArchiving(null)}>Keep team</Button>
              <Button variant="destructive" disabled={archive.isPending} onClick={() => archive.mutate(archiving.id)}>{archive.isPending ? "Archiving…" : "Archive team"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function LimitDialog({ tenantId, target, onClose, onSaved }) {
  const [value, setValue] = useState(target.current ? String(target.current.limit_credits) : "");
  const save = useMutation({
    mutationFn: (limit) => setBudgetLimit({ data: { tenantId, scope: target.scope, scopeId: target.scopeId, period: target.period, limit } }),
    onSuccess: async (_r, limit) => { await onSaved(); toast.success(limit === null ? "Limit removed" : "Limit saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const n = Number(value);
  const valid = value !== "" && Number.isInteger(n) && n >= 0 && n <= MAX_LIMIT;
  const u = usage(target.current);
  const period = PERIOD_LABEL[target.period].toLowerCase();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(n); }}>
          <DialogHeader>
            <DialogTitle>{PERIOD_LABEL[target.period]} limit for {target.name}</DialogTitle>
            <DialogDescription>The most credits {target.scope === "user" ? "this member" : target.scope === "team" ? "this team's members together" : "the whole workspace"} can spend {target.period === "daily" ? "each day" : "each month"}. Work that would go over it doesn't start.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-2">
            <Label htmlFor="limit-credits">Credits per {target.period === "daily" ? "day" : "month"}</Label>
            <Input id="limit-credits" type="number" min={0} max={MAX_LIMIT} step={1} inputMode="numeric" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              {u ? `${formatCredits(u.used)} credits used ${target.period === "daily" ? "today" : "this month"} so far.` : "Credits already spent this period count toward a new limit."}
              {valid && u && n < u.used && " That's below what's already used, so nothing more can start until the period resets."}
              {valid && n === 0 && " A limit of 0 stops all new spending."}
            </p>
          </div>
          <DialogFooter className="mt-6 gap-2 sm:justify-between">
            {target.current ? <Button type="button" variant="ghost" className="text-destructive" disabled={save.isPending} onClick={() => save.mutate(null)}>Remove {period} limit</Button> : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Saving…" : "Save limit"}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TeamDialog({ tenantId, team, onClose, onSaved }) {
  const [name, setName] = useState(team.name ?? "");
  const [description, setDescription] = useState(team.description ?? "");
  const save = useMutation({
    mutationFn: () => saveTeam({ data: { tenantId, teamId: team.id, team: { name, description } } }),
    onSuccess: async () => { await onSaved(); toast.success(team.id ? "Team saved" : "Team created"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{team.id ? "Edit team" : "New team"}</DialogTitle>
            <DialogDescription>Each member can be in one team. Put members in teams from the Members list below.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-4">
            <div className="space-y-2"><Label htmlFor="team-name">Name</Label><Input id="team-name" autoFocus maxLength={TEAM_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="team-desc">Description (optional)</Label><Input id="team-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save team"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
