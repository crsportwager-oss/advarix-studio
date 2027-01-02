// Image studio pieces for the Create tab (Section 16): style presets, export as PNG/JPEG/WebP, and a
// side-by-side comparison of versions with the prompt, preset, model, seed and cost of each.
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { EXPORT_FORMATS, blobFromBase64, convertImage, exportFileName, exportFormatsFor, saveBlob } from "@/lib/image-export";
import { IMAGE_PRESETS, getPreset } from "@/lib/image-presets";
import { getImageForExport } from "@/lib/library-fns";
import { JOB_STATES, getModel, supports } from "@/lib/models";
import { cn } from "@/lib/utils";

const credits = (n) => `${Number(n ?? 0).toLocaleString()} credit${n === 1 ? "" : "s"}`;

/** Pick a style preset, or none. Shown only for models that support presets. */
export function PresetPicker({ value, onChange }) {
  const chosen = getPreset(value);
  return (
    <div className="space-y-2">
      <Label id="g-preset-label">Style preset <span className="font-normal text-muted-foreground">(optional)</span></Label>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="g-preset-label">
        {[{ id: null, label: "None" }, ...IMAGE_PRESETS].map((p) => (
          <Button key={p.id ?? "none"} type="button" role="radio" aria-checked={value === p.id} size="sm"
            variant={value === p.id ? "default" : "outline"} onClick={() => onChange(p.id)}>{p.label}</Button>
        ))}
      </div>
      {chosen && <p className="text-xs text-muted-foreground">Added to your description: {chosen.text}</p>}
    </div>
  );
}

/** A "Download" menu offering the formats the model supports, at the image's generated size. */
export function ExportMenu({ tenantId, output, model, size = "sm", className }) {
  const [busy, setBusy] = useState(null);
  const formats = exportFormatsFor(model);
  if (output?.type !== "image" || formats.length === 0) return null;
  const save = async (format) => {
    setBusy(format);
    try {
      const original = blobFromBase64(await getImageForExport({ data: { tenantId, assetId: output.id } }));
      saveBlob(await convertImage(original, format), exportFileName(output.name, format));
    } catch (error) {
      toast.error(friendlyError(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size={size} className={className} disabled={Boolean(busy)} aria-label={`Download ${output.name}`}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-1 h-4 w-4" aria-hidden="true" />}
          {busy ? `Saving ${EXPORT_FORMATS[busy].label}…` : "Download"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">At the generated size</DropdownMenuLabel>
        {formats.map((f) => <DropdownMenuItem key={f} onSelect={() => save(f)}>{EXPORT_FORMATS[f].label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Side-by-side comparison of two to four image generations from this project's history. */
export function CompareDialog({ tenantId, generations, outputsById, open, onOpenChange }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>The description, preset, model, seed and cost of each, side by side.</DialogDescription>
        </DialogHeader>
        <div className={cn("grid gap-4", generations.length >= 3 ? "md:grid-cols-3 xl:grid-cols-4" : "md:grid-cols-2")}>
          {generations.map((g, i) => <CompareColumn key={g.id} index={i} tenantId={tenantId} generation={g} outputsById={outputsById} />)}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CompareColumn({ index, tenantId, generation: g, outputsById }) {
  const model = getModel(g.model_id);
  const outputs = g.output_asset_ids.map((oid) => outputsById.get(oid)).filter((o) => o?.preview_url);
  const rows = [
    ["Description", g.prompt],
    ["Preset", g.preset_label ?? "None"],
    ["Brand style", g.brand_style || "Not used"],
    ["Model", model ? `${model.label} (${model.provider})` : g.model_id],
    ["Seed", supports(model, "seed") ? (g.seed ?? "Not recorded") : "Not offered by this model"],
    ["Images", `${g.output_asset_ids.length} of ${g.count} delivered`],
    ["Cost", g.charged_credits != null ? `${credits(g.charged_credits)} charged` : `Quoted ${credits(g.estimated_credits)}`],
    ["Made", `${formatDate(g.created_date)} by ${g.requested_by}`],
  ];
  return (
    <section className="space-y-3 rounded-xl border border-border p-3" aria-label={`Version ${index + 1}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Version {index + 1}</h3>
        <span className="text-xs text-muted-foreground">{JOB_STATES[g.state] ?? g.state}</span>
      </div>
      {outputs.length ? (
        <div className={cn("grid gap-2", outputs.length > 1 && "grid-cols-2")}>
          {outputs.map((o) => (
            <figure key={o.id} className="space-y-1">
              <img src={o.preview_url} alt={o.name} className="aspect-square w-full rounded-lg bg-secondary object-contain" />
              <ExportMenu tenantId={tenantId} output={o} model={model} className="h-7 w-full text-xs" />
            </figure>
          ))}
        </div>
      ) : <p className="rounded-lg bg-secondary p-6 text-center text-xs text-muted-foreground">No image delivered</p>}
      <dl className="space-y-2 text-xs">
        {rows.map(([k, v]) => (
          <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>
        ))}
      </dl>
    </section>
  );
}
