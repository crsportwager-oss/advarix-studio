import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROLE_LABELS } from "@/lib/staff";
import { addStaff, listStaff, removeStaff } from "@/lib/staff-fns";

const KEY = ["admin", "staff"];
const ROLE_HELP = { support: "Reads and answers support requests.", finance: "Changes model prices, plans, packs and free credits." };

/** Support and finance staff (pricing v2.1, Section 23). Administrators are the Base44 app's admins. */
export function StaffSection() {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => listStaff() });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const done = (msg) => async () => { await queryClient.invalidateQueries({ queryKey: KEY }); await queryClient.invalidateQueries({ queryKey: ["admin", "audit"] }); toast.success(msg); };
  const add = useMutation({ mutationFn: () => addStaff({ data: { email, role } }), onSuccess: async () => { setEmail(""); await done("Staff member saved")(); }, onError: (e) => toast.error(friendlyError(e)) });
  const remove = useMutation({ mutationFn: (staffId) => removeStaff({ data: { staffId } }), onSuccess: done("Staff member removed"), onError: (e) => toast.error(friendlyError(e)) });
  return (
    <section aria-labelledby="staff-h">
      <h2 id="staff-h" className="mb-1 font-medium">Staff</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Administrators are the people with the admin role in Base44. Give others a narrower role here: {ROLE_LABELS.support.toLowerCase()} ({ROLE_HELP.support.toLowerCase().replace(/\.$/, "")}) or {ROLE_LABELS.finance.toLowerCase()} ({ROLE_HELP.finance.toLowerCase().replace(/\.$/, "")}). They need a Studio account with that email. Turn on two-step sign-in for the app in Base44 so all staff must use it.
      </p>
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (email) add.mutate(); }}>
        <div className="space-y-1.5"><Label htmlFor="staff-email">Email</Label><Input id="staff-email" type="email" className="w-72" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="space-y-1.5">
          <Label>Role</Label>
          <Select value={role} onValueChange={setRole}>
            <SelectTrigger aria-label="Role" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{["support", "finance"].map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={!email || add.isPending}><UserPlus className="mr-1 h-4 w-4" /> Add staff</Button>
      </form>
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.staff.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">No support or finance staff yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {data.staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span><strong>{s.email}</strong> · {ROLE_LABELS[s.role]} <span className="text-muted-foreground">· added {formatDate(s.created_date)}{s.added_by ? ` by ${s.added_by}` : ""}</span></span>
              <Button size="icon" variant="ghost" aria-label={`Remove ${s.email}`} disabled={remove.isPending} onClick={() => remove.mutate(s.id)}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
