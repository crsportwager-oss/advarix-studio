import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";

/** A list of short values typed one at a time (Enter or comma to add). */
export function TagInput({ id, value, onChange, placeholder, validate, max = 100 }) {
  const [draft, setDraft] = useState("");
  const commit = () => {
    const v = draft.trim().replace(/,$/, "");
    if (!v) return;
    if (validate && !validate(v)) { toast.error(`"${v}" isn't valid here.`); return; }
    if (value.length >= max) { toast.error(`You can add up to ${max}.`); return; }
    if (!value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div className="rounded-md border border-input p-2">
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Badge key={v} variant="secondary" className="gap-1 font-normal">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}><X className="h-3 w-3" /></button>
            </Badge>
          ))}
        </div>
      )}
      <input id={id} className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" placeholder={placeholder} value={draft}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commit(); } }} />
    </div>
  );
}

