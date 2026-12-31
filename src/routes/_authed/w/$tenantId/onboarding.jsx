import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { saveOnboarding } from "@/lib/server-fns";
import { workspaceQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/onboarding")({
  head: () => ({ meta: [{ title: "Get started · Advarix Studio" }] }),
  component: Onboarding,
});

const STEPS = [
  {
    key: "audience",
    title: "What best describes you?",
    options: [
      ["creator", "Content creator"], ["influencer", "Influencer"], ["business", "Business owner"], ["agency", "Agency"],
      ["filmmaker", "Filmmaker"], ["educator", "Educator"], ["enterprise", "Enterprise team"],
    ],
  },
  {
    key: "formats",
    multi: true,
    title: "What will you make?",
    hint: "Pick all that apply.",
    options: [
      ["image", "Images"], ["video", "Video"], ["audio", "Voice-over"], ["music", "Music"],
      ["ads", "Ads"], ["film", "Short films"], ["influencer", "AI influencer content"], ["multilingual", "Translations"],
    ],
  },
  {
    key: "skill",
    title: "How much experience do you have with video and design tools?",
    options: [["beginner", "New to this"], ["intermediate", "Some experience"], ["professional", "Professional"]],
  },
  {
    key: "mode",
    title: "How do you want to work?",
    options: [
      ["autopilot", "Autopilot", "Describe it; Studio plans every step and shows you the cost first."],
      ["professional", "Professional", "Choose models, shots, voices and edits yourself."],
    ],
  },
  {
    key: "tier",
    title: "Default quality",
    hint: "Higher quality costs more credits per job. Each project can choose its own.",
    options: [
      ["economy", "Economy", "Fast drafts and social posts"],
      ["professional", "Professional", "Client-ready work"],
      ["cinematic", "Cinematic", "Highest quality, highest cost"],
    ],
  },
];

function Onboarding() {
  const { tenantId } = Route.useParams();
  const { data } = useQuery(workspaceQuery(tenantId));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState({ formats: [], goals: [] });
  const canManage = data && (data.role === "owner" || data.role === "admin");

  const save = useMutation({
    mutationFn: (skipped) => saveOnboarding({ data: { tenantId, answers: { ...answers, skipped } } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
      navigate({ to: "/w/$tenantId", params: { tenantId } });
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (data && !canManage) {
    return <p className="text-sm text-muted-foreground">Only owners and admins can set up this workspace.</p>;
  }

  const current = STEPS[step];
  const value = answers[current.key];
  const answered = current.multi ? value.length > 0 : !!value;
  const choose = (v) =>
    setAnswers((a) => ({
      ...a,
      [current.key]: current.multi ? (a[current.key].includes(v) ? a[current.key].filter((x) => x !== v) : [...a[current.key], v]) : v,
    }));

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 flex items-center gap-4">
        <Progress value={((step + 1) / STEPS.length) * 100} className="h-1.5" aria-label={`Question ${step + 1} of ${STEPS.length}`} />
        <span className="shrink-0 text-xs text-muted-foreground">
          {step + 1} / {STEPS.length}
        </span>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{current.title}</h1>
      {current.hint && <p className="mt-1.5 text-sm text-muted-foreground">{current.hint}</p>}

      <div role={current.multi ? "group" : "radiogroup"} aria-label={current.title} className="mt-6 grid gap-3 sm:grid-cols-2">
        {current.options.map(([v, label, desc]) => {
          const selected = current.multi ? value.includes(v) : value === v;
          return (
            <button
              key={v}
              type="button"
              role={current.multi ? "checkbox" : "radio"}
              aria-checked={selected}
              onClick={() => choose(v)}
              className={cn(
                "flex items-start gap-3 rounded-xl border p-4 text-left transition-colors",
                selected ? "border-primary bg-primary/10" : "border-border bg-card hover:border-primary/50",
              )}
            >
              <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", selected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")}>
                {selected && <Check className="h-3 w-3" />}
              </span>
              <span>
                <span className="block text-sm font-medium">{label}</span>
                {desc && <span className="mt-0.5 block text-xs text-muted-foreground">{desc}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-10 flex items-center justify-between">
        <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(true)}>
          Skip for now
        </Button>
        <div className="flex gap-2">
          {step > 0 && (
            <Button variant="outline" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button disabled={!answered} onClick={() => setStep(step + 1)}>
              Continue
            </Button>
          ) : (
            <Button disabled={!answered || save.isPending} onClick={() => save.mutate(false)}>
              {save.isPending ? "Saving…" : "Finish"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
