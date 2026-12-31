import { useMutation } from "@tanstack/react-query";
import { Play, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { setPushDeviceAlerts } from "@/lib/collab-fns";
import { buzz, canVibrate, playChime, readInAppAlerts, saveInAppAlerts } from "@/lib/in-app-alerts";
import { EMAIL_KINDS, VIBRATION } from "@/lib/notify";

/** Sound and vibration while the app is open, for this browser only. */
export function InAppAlerts() {
  const [prefs, setPrefs] = useState(null);
  const [vibrates, setVibrates] = useState(false);
  useEffect(() => { setPrefs(readInAppAlerts()); setVibrates(canVibrate()); }, []);
  if (!prefs) return null;
  const set = (patch) => {
    const next = saveInAppAlerts({ ...prefs, ...patch });
    setPrefs(next);
    if (patch.sound) playChime();
    if (patch.vibrate) buzz();
  };
  return (
    <section aria-labelledby="inapp-h" className="rounded-xl border border-border p-4">
      <h3 id="inapp-h" className="flex items-center gap-2 font-medium"><Volume2 className="h-4 w-4 text-primary" aria-hidden /> Sounds while the app is open</h3>
      <p className="mt-1 text-sm text-muted-foreground">For this browser only. Nothing plays during your quiet hours, or for snoozed threads.</p>
      <div className="mt-3 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="inapp-sound" className="font-normal">Play a chime when something new arrives</Label>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-8" onClick={() => playChime() || toast.error("This browser can't play sounds.")}><Play className="mr-1 h-3.5 w-3.5" aria-hidden />Hear it</Button>
            <Switch id="inapp-sound" checked={prefs.sound} onCheckedChange={(v) => set({ sound: v })} />
          </div>
        </div>
        {vibrates && (
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="inapp-vibrate" className="font-normal">Vibrate too <span className="text-muted-foreground">(phones that can vibrate)</span></Label>
            <Switch id="inapp-vibrate" checked={prefs.vibrate} onCheckedChange={(v) => set({ vibrate: v })} />
          </div>
        )}
      </div>
    </section>
  );
}

/** Which kinds make a sound on one push device, and how it vibrates. Saved with a button. */
export function DeviceAlerts({ tenantId, device, onSaved }) {
  const [draft, setDraft] = useState(device.alerts);
  const dirty = JSON.stringify([...draft.soundKinds].sort()) + draft.vibration !== JSON.stringify([...device.alerts.soundKinds].sort()) + device.alerts.vibration;
  const save = useMutation({
    mutationFn: () => setPushDeviceAlerts({ data: { tenantId, deviceId: device.id, soundKinds: draft.soundKinds, vibration: draft.vibration } }),
    onSuccess: async () => { toast.success(`Saved for ${device.label}`); await onSaved(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const toggle = (kind, on) => setDraft((d) => ({ ...d, soundKinds: on ? [...d.soundKinds, kind] : d.soundKinds.filter((k) => k !== kind) }));
  const id = `dev-${device.id}`;
  return (
    <div className="mt-2 space-y-3 rounded-lg bg-muted/40 p-3">
      <fieldset>
        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sound and vibration for</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {Object.entries(EMAIL_KINDS).map(([k, v]) => (
            <Label key={k} htmlFor={`${id}-${k}`} className="flex items-center gap-2 font-normal">
              <Checkbox id={`${id}-${k}`} checked={draft.soundKinds.includes(k)} onCheckedChange={(on) => toggle(k, on === true)} />
              {v.label}
            </Label>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Unticked kinds still show up on this device, silently.</p>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor={`${id}-vib`} className="text-sm font-normal">Vibration</Label>
        <Select value={draft.vibration} onValueChange={(v) => setDraft((d) => ({ ...d, vibration: v }))}>
          <SelectTrigger id={`${id}-vib`} className="h-9 w-48"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(VIBRATION).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">Your device has the final say: Do Not Disturb, Focus and its own notification settings still apply. Only some phones, mostly Android, vibrate for web notifications.</p>
      {dirty && (
        <div className="flex gap-2">
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>Save</Button>
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setDraft(device.alerts)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}
