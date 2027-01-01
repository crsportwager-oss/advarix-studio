import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { addPricingPreset } from "@/lib/plan-fns";

/** Adds the pricing document's plans and packs as drafts (pricing v2.1); existing names are left alone. */
export function PricingPresetButton() {
  const queryClient = useQueryClient();
  const add = useMutation({
    mutationFn: () => addPricingPreset(),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      const n = r.plans.length + r.packs.length;
      toast.success(n ? `Added ${r.plans.length} plans and ${r.packs.length} packs as drafts. Switch each one on when you're ready.` : "The pricing document's plans and packs are already here.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Button variant="outline" onClick={() => add.mutate()} disabled={add.isPending}>
      {add.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileDown className="mr-1 h-4 w-4" />} Add pricing document drafts
    </Button>
  );
}
