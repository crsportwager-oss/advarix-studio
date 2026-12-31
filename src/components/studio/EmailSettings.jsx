import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, ChevronDown, Loader2, Mail, Smartphone, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DeviceAlerts, InAppAlerts } from "@/components/studio/AlertSettings";
import { QuietHoursEditor } from "@/components/studio/QuietHours";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { DELIVERY, EMAIL_KINDS } from "@/lib/notify";
import { addPushDevice, removePushDevice, saveEmailSettings, sendTestPush } from "@/lib/collab-fns";
import { currentSubscription, deviceLabel, pushSupport, subscribeHere } from "@/lib/push-client";
import { emailSettingsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A button that opens the member's notification choices for this workspace. Each switch saves at once. */
export function EmailSettingsButton({ tenantId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><BellRing className="mr-1 h-4 w-4" /> Notification settings</Button>
      {open && <SettingsDialog tenantId={tenantId} onClose={() => setOpen(false)} />}
    </>
  );
}

function SettingsDialog({ tenantId, onClose }) {
  const queryClient = useQueryClient();
  const key = emailSettingsQuery(tenantId).queryKey;
  const { data, error, isPending, refetch } = useQuery(emailSettingsQuery(tenantId));
  const save = useMutation({
    mutationFn: (next) => saveEmailSettings({ data: { tenantId, prefs: next.prefs, pushPrefs: next.pushPrefs, delivery: next.delivery, quiet: next.quiet, timeZone: browserZone() } }),
    onMutate: async (next) => {
      const before = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (d) => ({ ...d, ...next }));
      return { before };
    },
    onError: (e, _n, ctx) => { queryClient.setQueryData(key, ctx.before); toast.error(friendlyError(e)); },
    onSuccess: () => toast.success("Notification settings saved"),
  });
  const current = () => ({ prefs: data.prefs, pushPrefs: data.pushPrefs, delivery: data.delivery, quiet: data.quiet });
  const set = (channel, kind, v) => save.mutate({ ...current(), [channel]: { ...data[channel], [kind]: v } });
  const setDelivery = (delivery) => save.mutate({ ...current(), delivery });
  const setQuiet = (quiet) => save.mutate({ ...current(), quiet });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Notification settings</DialogTitle>
          <DialogDescription>{data ? <>Emails go to <span className="font-medium text-foreground">{data.email}</span>. These choices are for this workspace only.</> : "Choose how you hear about things in this workspace."}</DialogDescription>
        </DialogHeader>
        {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">How emails arrive</legend>
              <RadioGroup value={data.delivery} onValueChange={setDelivery} disabled={save.isPending || !data.allowed.email} className="grid gap-2 sm:grid-cols-3">
                {Object.entries(DELIVERY).map(([value, { label }]) => (
                  <Label key={value} htmlFor={`delivery-${value}`} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-normal has-[button[data-state=checked]]:border-primary has-[button[data-state=checked]]:bg-primary/5">
                    <RadioGroupItem id={`delivery-${value}`} value={value} />{label}
                  </Label>
                ))}
              </RadioGroup>
              <p className="text-xs text-muted-foreground">{DELIVERY[data.delivery]?.help} Push and your inbox aren't affected.</p>
              {(!data.allowed.email || !data.allowed.push) && (
                <p role="note" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                  {!data.allowed.email && !data.allowed.push ? "This workspace's admins have turned off notification emails and push. You'll still see everything in your inbox."
                    : !data.allowed.email ? "This workspace's admins have turned off notification emails. Push and your inbox still work."
                    : "This workspace's admins have turned off push notifications. Emails and your inbox still work."}
                </p>
              )}
              {data.usesDefaults && <p className="text-xs text-muted-foreground">You're using this workspace's default settings. Changing anything here makes these choices your own.</p>}
            </fieldset>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="pb-2 font-medium">Notify me about</th>
                  <th scope="col" className="w-16 pb-2 text-center font-medium"><Mail className="mx-auto mb-1 h-4 w-4" aria-hidden />Email</th>
                  <th scope="col" className="w-16 pb-2 text-center font-medium"><Smartphone className="mx-auto mb-1 h-4 w-4" aria-hidden />Push</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {Object.entries(EMAIL_KINDS).map(([k, { label, help }]) => (
                  <tr key={k}>
                    <td className="py-3 pr-3"><p className="font-medium">{label}</p><p className="text-muted-foreground">{help}</p></td>
                    <td className="py-3 text-center"><Switch aria-label={`${label} by email`} checked={data.allowed.email && data.prefs[k]} disabled={save.isPending || !data.allowed.email} onCheckedChange={(v) => set("prefs", k, v)} /></td>
                    <td className="py-3 text-center"><Switch aria-label={`${label} by push`} checked={data.push.ready && data.allowed.push && data.pushPrefs[k]} disabled={save.isPending || !data.push.ready || !data.allowed.push} onCheckedChange={(v) => set("pushPrefs", k, v)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">Everything also appears in your inbox (the bell at the top), whatever you choose here.</p>
            <MemberQuietHours key={JSON.stringify(data.quiet)} quiet={data.quiet} quietNow={data.quietNow} zone={data.timeZone ?? browserZone() ?? "UTC"} saving={save.isPending} onSave={setQuiet} />
            <InAppAlerts />
            <PushDevices tenantId={tenantId} push={data.push} allowed={data.allowed.push} onChange={() => queryClient.invalidateQueries({ queryKey: key })} />
            <p className="text-xs text-muted-foreground">Reminders arrive soon after {data.reminderHour}:00 in {data.timeZone ?? browserZone() ?? "UTC"}. Your time zone is taken from your browser when you open My work.</p>
            <p className="text-xs text-muted-foreground">To stop repeats, you get at most one reply notification per thread every 15 minutes, one reviewer notification per review link every 30 minutes, and 50 a day from a workspace, for email and push each.</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Quiet hours, saved with a button so typing a time doesn't save half a time. */
function MemberQuietHours({ quiet, quietNow, zone, saving, onSave }) {
  const [draft, setDraft] = useState(quiet);
  const dirty = JSON.stringify(draft) !== JSON.stringify(quiet);
  const invalid = draft.enabled && draft.start === draft.end && !draft.weekends;
  return (
    <section aria-label="Quiet hours" className="rounded-xl border border-border p-4">
      <QuietHoursEditor id="my-quiet" value={draft} onChange={setDraft} disabled={saving}
        help={`Push pauses and emails wait until quiet hours end, then arrive as one email. Your inbox still gets everything. Times are in ${zone}.`} />
      {quietNow && !dirty && <p className="mt-2 text-xs text-muted-foreground">It's your quiet hours now.</p>}
      {dirty && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={saving || invalid} onClick={() => onSave(draft)}>Save quiet hours</Button>
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(quiet)}>Cancel</Button>
        </div>
      )}
    </section>
  );
}

const SUPPORT_TEXT = {
  unsupported: "This browser can't receive push notifications.",
  "ios-needs-install": "On iPhone and iPad, first add Advarix Studio to your Home Screen (Share → Add to Home Screen), then open it from there to turn on push.",
  denied: "Notifications are blocked for this site. Allow them in your browser's site settings, then reopen this window.",
};

function PushDevices({ tenantId, push, allowed, onChange }) {
  const [support, setSupport] = useState("checking");
  const [hereEndpoint, setHereEndpoint] = useState(null);
  const [openDevice, setOpenDevice] = useState(null);
  useEffect(() => {
    setSupport(pushSupport());
    currentSubscription().then((s) => setHereEndpoint(s?.endpoint ?? null)).catch(() => null);
  }, []);
  const thisOn = Boolean(hereEndpoint) && push.devices.some((d) => d.endpoint === hereEndpoint);

  const turnOn = useMutation({
    mutationFn: async () => {
      const subscription = await subscribeHere(push.publicKey);
      await addPushDevice({ data: { tenantId, subscription, label: deviceLabel() } });
      return subscription.endpoint;
    },
    onSuccess: async (endpoint) => { setHereEndpoint(endpoint); await onChange(); toast.success("Push is on for this device"); },
    onError: (e) => { setSupport(pushSupport()); toast.error(friendlyError(e)); },
  });
  // Removing a device only stops this workspace's notifications; the browser may still get other workspaces'.
  const remove = useMutation({
    mutationFn: (device) => removePushDevice({ data: { tenantId, deviceId: device.id } }),
    onSuccess: onChange,
    onError: (e) => toast.error(friendlyError(e)),
  });
  const test = useMutation({
    mutationFn: () => sendTestPush({ data: { tenantId } }),
    onSuccess: async (r) => {
      if (r.sent) toast.success(r.sent === 1 ? "Test sent. It should appear in a few seconds." : `Test sent to ${r.sent} devices.`);
      else toast.error("No device accepted the test. Try turning push off and on again.");
      if (r.removed) await onChange();
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <section aria-labelledby="push-h" className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="push-h" className="flex items-center gap-2 font-medium"><Smartphone className="h-4 w-4 text-primary" /> Push notifications</h3>
        {push.ready && allowed && push.devices.length > 0 && <Button size="sm" variant="ghost" disabled={test.isPending} onClick={() => test.mutate()}>{test.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Send a test</Button>}
      </div>
      {!push.ready ? (
        <p className="mt-2 text-sm text-muted-foreground">Push isn't set up for this app yet. The app's owner needs to add its push keys.</p>
      ) : !allowed ? (
        <p className="mt-2 text-sm text-muted-foreground">Push is turned off for this workspace by its admins.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">Get notifications on this device even when Advarix Studio isn't open.</p>
          <div className="mt-3">
            {thisOn ? (
              <Badge className="bg-primary/15 text-primary hover:bg-primary/15">On for this device</Badge>
            ) : SUPPORT_TEXT[support] ? (
              <p className="text-sm text-muted-foreground">{SUPPORT_TEXT[support]}</p>
            ) : (
              <Button size="sm" disabled={support === "checking" || turnOn.isPending} onClick={() => turnOn.mutate()}>
                {turnOn.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Turn on for this device
              </Button>
            )}
          </div>
          {push.devices.length > 0 && (
            <ul className="mt-3 divide-y divide-border text-sm">
              {push.devices.map((d) => (
                <li key={d.id} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span>{d.label}{d.endpoint === hereEndpoint && <span className="text-muted-foreground"> (this device)</span>}</span>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" className="h-8" aria-expanded={openDevice === d.id} onClick={() => setOpenDevice(openDevice === d.id ? null : d.id)}>
                        Sound and vibration <ChevronDown className={cn("ml-1 h-3.5 w-3.5 transition-transform", openDevice === d.id && "rotate-180")} aria-hidden />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Stop push on ${d.label}`} disabled={remove.isPending} onClick={() => remove.mutate(d)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </div>
                  {openDevice === d.id && <DeviceAlerts key={JSON.stringify(d.alerts)} tenantId={tenantId} device={d} onSaved={onChange} />}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
