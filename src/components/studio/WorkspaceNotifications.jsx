import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BellRing, Loader2, Mail, PenLine, Siren, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { DigestPreviewButton } from "@/components/studio/DigestPreview";
import { DeliverySummaryExport } from "@/components/studio/NotificationExport";
import { QuietHoursEditor } from "@/components/studio/QuietHours";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { DELIVERY, EMAIL_KINDS } from "@/lib/notify";
import { saveNotificationPolicy } from "@/lib/notify-admin-fns";
import { notificationPolicyQuery } from "@/lib/studio-queries";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const strip = ({ email, push, defaults }) => ({ email, push, defaults });

/** Owners and admins: what's allowed in the workspace, and the defaults for members. */
export function WorkspaceNotifications({ tenantId }) {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery(notificationPolicyQuery(tenantId));
  const [draft, setDraft] = useState(null);
  useEffect(() => { if (data) setDraft(strip(data.policy)); }, [data]);
  const save = useMutation({
    mutationFn: () => saveNotificationPolicy({ data: { tenantId, policy: draft } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
      toast.success("Notification settings saved for the workspace");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="notif-h">
      <h2 id="notif-h" className="flex items-center gap-2 font-medium"><BellRing className="h-4 w-4 text-primary" /> Notifications</h2>
      <p className="mt-1 text-sm text-muted-foreground">For everyone in this workspace. Members can still change their own settings, within what's allowed here.</p>
      {isPending || (data && !draft) ? <Loading /> : error ? <div className="mt-4"><ErrorState error={error} onRetry={refetch} /></div> : (
        <Editor data={data} draft={draft} setDraft={setDraft} save={save} />
      )}
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-border p-4">
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">Notification emails</h3>
          <p className="text-sm text-muted-foreground">Change the wording of each email, set rules that escalate tasks that wait too long, or see what members on a daily or weekly summary, or with quiet hours, get.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/w/$tenantId/email-templates" params={{ tenantId }}><PenLine className="mr-1 h-4 w-4" aria-hidden />Edit email wording</Link></Button>
          <Button asChild variant="outline"><Link to="/w/$tenantId/escalations" params={{ tenantId }}><Siren className="mr-1 h-4 w-4" aria-hidden />Escalation rules</Link></Button>
          <DigestPreviewButton tenantId={tenantId} />
        </div>
      </div>
      <div className="mt-6"><DeliverySummaryExport tenantId={tenantId} /></div>
    </section>
  );
}

function Editor({ data, draft, setDraft, save }) {
  const dirty = JSON.stringify(draft) !== JSON.stringify(strip(data.policy));
  const setDefault = (channel, kind, v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, [channel]: { ...d.defaults[channel], [kind]: v } } }));
  const o = data.overview;

  return (
    <form className="mt-5 space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-medium">Allowed in this workspace</legend>
        <Toggle id="allow-email" icon={Mail} label="Notification emails" checked={draft.email} onChange={(v) => setDraft((d) => ({ ...d, email: v }))}
          help={draft.email ? "Members get the emails they've left on." : "No one gets notification emails from this workspace, including summaries and reminders. Invitations are still sent."} />
        <Toggle id="allow-push" icon={Smartphone} label="Push notifications" checked={draft.push} onChange={(v) => setDraft((d) => ({ ...d, push: v }))}
          help={!data.pushReady ? "Push isn't set up for this app yet, so this has no effect until it is." : draft.push ? "Members can turn on push on their devices." : "No push notifications from this workspace. Members' devices are kept, so push works again if you turn this back on."} />
        <p className="text-xs text-muted-foreground">The in-app inbox always works, whatever you choose here.</p>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Defaults for members</legend>
        <p className="text-sm text-muted-foreground">Apply to members who haven't changed their own notification settings, now and when they join. Changing these doesn't override anyone's own choices.</p>
        <RadioGroup value={draft.defaults.delivery} onValueChange={(v) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, delivery: v } }))} disabled={!draft.email} className="grid gap-2 sm:grid-cols-3" aria-label="How emails arrive by default">
          {Object.entries(DELIVERY).map(([value, { label }]) => (
            <Label key={value} htmlFor={`def-delivery-${value}`} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-normal has-[button[data-state=checked]]:border-primary has-[button[data-state=checked]]:bg-primary/5">
              <RadioGroupItem id={`def-delivery-${value}`} value={value} />{label}
            </Label>
          ))}
        </RadioGroup>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="pb-2 font-medium">Notify about</th>
              <th scope="col" className="w-16 pb-2 text-center font-medium">Email</th>
              <th scope="col" className="w-16 pb-2 text-center font-medium">Push</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {Object.entries(EMAIL_KINDS).map(([k, { label }]) => (
              <tr key={k}>
                <td className="py-2.5 pr-3">{label}</td>
                <td className="py-2.5 text-center"><Switch aria-label={`${label} by email, by default`} checked={draft.email && draft.defaults.email[k]} disabled={!draft.email} onCheckedChange={(v) => setDefault("email", k, v)} /></td>
                <td className="py-2.5 text-center"><Switch aria-label={`${label} by push, by default`} checked={draft.push && draft.defaults.push[k]} disabled={!draft.push} onCheckedChange={(v) => setDefault("push", k, v)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="rounded-xl border border-border p-4">
          <QuietHoursEditor id="def-quiet" label="Default quiet hours" value={draft.defaults.quiet}
            onChange={(quiet) => setDraft((d) => ({ ...d, defaults: { ...d.defaults, quiet } }))}
            help="In each member's own time zone. Push pauses and emails wait until quiet hours end, then arrive as one email." />
        </div>
      </fieldset>

      <div className="rounded-xl bg-muted/40 p-4 text-sm" aria-label="Team overview">
        <p className="font-medium">Your team today</p>
        <p className="mt-1 text-muted-foreground">
          {plural(o.members, "active member")} · {o.usingDefaults} using the defaults · {o.delivery.daily} on a daily summary · {o.delivery.weekly} on a weekly summary · {o.quietHours ?? 0} with quiet hours · {o.withPush} with push on a device
        </p>
        {Object.entries(o.emailOff).some(([, n]) => n > 0) && (
          <p className="mt-1 text-muted-foreground">
            Emails turned off: {Object.entries(o.emailOff).filter(([, n]) => n > 0).map(([k, n]) => `${EMAIL_KINDS[k].label.toLowerCase()} (${n})`).join(", ")}
          </p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">Counts only. Each person's own settings stay private.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!dirty || save.isPending || (draft.defaults.quiet.enabled && draft.defaults.quiet.start === draft.defaults.quiet.end && !draft.defaults.quiet.weekends)}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save notification settings</Button>
        {dirty && <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => setDraft(strip(data.policy))}>Discard changes</Button>}
      </div>
    </form>
  );
}

function Toggle({ id, icon: Icon, label, help, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id} className="flex items-center gap-2 font-medium"><Icon className="h-4 w-4 text-muted-foreground" aria-hidden />{label}</Label>
        <p className="text-sm text-muted-foreground">{help}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
