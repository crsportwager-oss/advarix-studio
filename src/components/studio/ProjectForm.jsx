import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MODE_LABELS, TIER_LABELS } from "@/components/studio/parts";

const NO_BRAND = "__none__";

/** Shared fields for creating and editing a project. `value` is { name, brand_id, mode, tier, max_approved_spend }. */
export function ProjectFields({ value, onChange, brands, disabled, canSetCap = true }) {
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="p-name">Project name</Label>
        <Input id="p-name" maxLength={120} disabled={disabled} placeholder="e.g. Spring launch campaign" value={value.name} onChange={(e) => set("name")(e.target.value)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Brand kit</Label>
          <Select disabled={disabled} value={value.brand_id ?? NO_BRAND} onValueChange={(v) => set("brand_id")(v === NO_BRAND ? null : v)}>
            <SelectTrigger aria-label="Brand kit"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_BRAND}>No brand kit</SelectItem>
              {brands.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Mode</Label>
          <Select disabled={disabled} value={value.mode} onValueChange={set("mode")}>
            <SelectTrigger aria-label="Mode"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(MODE_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>Quality tier</Label>
          <Select disabled={disabled} value={value.tier} onValueChange={set("tier")}>
            <SelectTrigger aria-label="Quality tier"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(TIER_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="p-cap">Spending cap (credits)</Label>
          <Input
            id="p-cap"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            disabled={disabled || !canSetCap}
            title={canSetCap ? undefined : "Only owners and admins can change the spending cap"}
            placeholder="No cap"
            value={value.max_approved_spend ?? ""}
            onChange={(e) => set("max_approved_spend")(e.target.value === "" ? null : Math.max(0, Math.floor(Number(e.target.value))))}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Every paid job shows its price before it starts. The cap stops the project from spending more than this in total.</p>
    </div>
  );
}

export const emptyProject = (defaults = {}) => ({
  name: "",
  brand_id: null,
  mode: defaults.mode ?? "autopilot",
  tier: defaults.tier ?? "economy",
  max_approved_spend: null,
});
