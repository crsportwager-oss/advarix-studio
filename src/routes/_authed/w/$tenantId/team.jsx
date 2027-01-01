import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, PageHeader, ROLE_HELP, ROLE_LABELS, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { inviteExpired } from "@/lib/invitations";
import { changeMemberRole, inviteMember, removeMember } from "@/lib/server-fns";
import { membersQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/team")({
  head: () => ({ meta: [{ title: "Team · Advarix Studio" }] }),
  component: TeamPage,
});

function TeamPage() {
  const { tenantId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(membersQuery(tenantId));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
  const onError = (e) => toast.error(friendlyError(e));
  const changeRole = useMutation({ mutationFn: (v) => changeMemberRole({ data: { tenantId, ...v } }), onSuccess: () => { refresh(); toast.success("Role updated"); }, onError });
  const remove = useMutation({
    mutationFn: (membershipId) => removeMember({ data: { tenantId, membershipId } }),
    onSuccess: async (res) => {
      if (res.leftWorkspace) { await queryClient.invalidateQueries(); navigate({ to: "/workspaces" }); return; }
      refresh();
      const gone = [res.metaDisconnected && "Meta", res.googleDisconnected && "Google Ads", res.tiktokDisconnected && "TikTok"].filter(Boolean);
      if (gone.length) toast.warning(`${gone.join(" and ")} ${gone.length === 1 ? "was" : "were"} disconnected`, { description: `They had connected the workspace's ${gone.join(" and ")} account with their own sign-in. An owner or admin can connect it again in Settings.` });
      if (res.openTasks) toast.warning(`Removed. They still have ${res.openTasks} open ${res.openTasks === 1 ? "task" : "tasks"}`, { description: "Those tasks stay assigned to them and are marked in each project's task list. Reassign them so nothing is missed." });
      else toast.success("Removed");
    },
    onError,
  });
  const reinvite = useMutation({
    mutationFn: (m) => inviteMember({ data: { tenantId, email: m.user_email, role: m.role } }),
    onSuccess: (r, m) => { refresh(); toast.success(r.emailed ? `New invitation emailed to ${m.user_email}` : `Invitation renewed for ${m.user_email}`); },
    onError,
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { members, canManage, myRole, myEmail } = data;
  const assignable = Object.keys(ROLE_LABELS).filter((r) => r !== "owner" || myRole === "owner");

  return (
    <>
      <PageHeader title="Team" description="Invite people and choose exactly what each person can do." />
      {canManage && <InviteForm tenantId={tenantId} roles={assignable} onDone={refresh} />}
      <div className="overflow-hidden rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Person</th>
              <th scope="col" className="px-4 py-3 font-medium">Role</th>
              <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">Since</th>
              <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {members.map((m) => {
              const isMe = m.user_email === myEmail;
              const canChange = canManage && !isMe && (m.role !== "owner" || myRole === "owner");
              return (
                <tr key={m.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium">{m.user_email}{isMe && <span className="ml-1.5 text-xs text-muted-foreground">(you)</span>}</div>
                    {m.status === "invited" && (inviteExpired(m)
                      ? <Badge variant="outline" className="mt-1 border-amber-500/50 text-[10px] text-amber-400">Invitation expired {formatDate(m.invite_expires_at)}</Badge>
                      : <Badge variant="outline" className="mt-1 text-[10px]">Invited · expires {formatDate(m.invite_expires_at)}</Badge>)}
                  </td>
                  <td className="px-4 py-3">
                    {canChange ? (
                      <Select value={m.role} onValueChange={(role) => changeRole.mutate({ membershipId: m.id, role })}>
                        <SelectTrigger className="h-8 w-32" aria-label={`Role for ${m.user_email}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{assignable.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : (
                      <span title={ROLE_HELP[m.role]}>{ROLE_LABELS[m.role]}</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 text-muted-foreground sm:table-cell">{formatDate(m.created_date)}</td>
                  <td className="px-4 py-3 text-right">
                    {canChange && inviteExpired(m) && (
                      <Button size="sm" variant="outline" className="mr-1" disabled={reinvite.isPending} onClick={() => reinvite.mutate(m)}
                        aria-label={`Invite again ${m.user_email}`}>Invite again</Button>
                    )}
                    {(canChange || isMe) && (
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={remove.isPending}
                        onClick={() => { if (window.confirm(isMe ? "Leave this workspace?" : `Remove ${m.user_email}?`)) remove.mutate(m.id); }}>
                        {isMe ? "Leave" : m.status === "invited" ? "Cancel invite" : "Remove"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <section className="mt-8" aria-labelledby="roles-h">
        <h2 id="roles-h" className="mb-3 text-sm font-medium text-muted-foreground">What each role can do</h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {Object.entries(ROLE_HELP).map(([r, help]) => (
            <div key={r} className="rounded-lg border border-border p-3"><dt className="font-medium">{ROLE_LABELS[r]}</dt><dd className="mt-0.5 text-muted-foreground">{help}</dd></div>
          ))}
        </dl>
      </section>
    </>
  );
}

function InviteForm({ tenantId, roles, onDone }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const invite = useMutation({
    mutationFn: () => inviteMember({ data: { tenantId, email: email.trim(), role } }),
    onSuccess: (r) => {
      toast.success(r.emailed ? `Invitation emailed to ${email.trim()}` : `Invitation created for ${email.trim()}`, {
        description: r.emailed ? "They can accept it after signing in with this email." : "We couldn't email it, so let them know. They'll see it on their Workspaces page when they sign in with this email.",
      });
      setEmail(""); onDone();
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <form className="mb-6 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-end"
      onSubmit={(e) => { e.preventDefault(); if (email.trim()) invite.mutate(); }}>
      <div className="flex-1 space-y-2"><Label htmlFor="inv-email">Invite by email</Label><Input id="inv-email" type="email" maxLength={200} placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div className="space-y-2">
        <Label>Role</Label>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger aria-label="Role" className="w-full sm:w-36"><SelectValue /></SelectTrigger>
          <SelectContent>{roles.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <Button type="submit" disabled={!email.trim() || invite.isPending}><UserPlus className="mr-1 h-4 w-4" /> {invite.isPending ? "Inviting…" : "Invite"}</Button>
    </form>
  );
}
