import { Moon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** Quiet hours: on/off, from and until (local time), and whether weekends are quiet too. */
export function QuietHoursEditor({ id, value, onChange, disabled = false, label = "Quiet hours", help }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Label htmlFor={`${id}-on`} className="flex items-center gap-2 font-medium"><Moon className="h-4 w-4 text-muted-foreground" aria-hidden />{label}</Label>
          {help && <p className="text-sm text-muted-foreground">{help}</p>}
        </div>
        <Switch id={`${id}-on`} checked={value.enabled} disabled={disabled} onCheckedChange={(v) => set({ enabled: v })} />
      </div>
      {value.enabled && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${id}-start`} className="text-xs text-muted-foreground">From</Label>
            <Input id={`${id}-start`} type="time" step={900} className="w-32" value={value.start} disabled={disabled} onChange={(e) => e.target.value && set({ start: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-end`} className="text-xs text-muted-foreground">Until</Label>
            <Input id={`${id}-end`} type="time" step={900} className="w-32" value={value.end} disabled={disabled} onChange={(e) => e.target.value && set({ end: e.target.value })} />
          </div>
          <Label htmlFor={`${id}-weekends`} className="flex h-10 items-center gap-2 font-normal">
            <Checkbox id={`${id}-weekends`} checked={value.weekends} disabled={disabled} onCheckedChange={(v) => set({ weekends: v === true })} />
            All weekend
          </Label>
        </div>
      )}
      {value.enabled && value.start === value.end && !value.weekends && <p role="alert" className="text-sm text-destructive">Choose different start and end times, or tick All weekend.</p>}
    </div>
  );
}
