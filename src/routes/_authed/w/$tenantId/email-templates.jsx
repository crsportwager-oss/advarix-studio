import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Loader2, PenLine, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { getEmailTemplates, previewEmailTemplate, saveEmailTemplates } from "@/lib/email-template-fns";
import { PLACEHOLDER_HELP, TEMPLATE_KINDS, TEMPLATE_LIMITS, checkTemplates } from "@/lib/email-templates";
import { workspaceQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/email-templates")({ component: EmailTemplatesPage });


const same = (a, b) => JSON.stringify(normal(a)) === JSON.stringify(normal(b));
function normal(t) {
  const kinds = {};
  for (const k of Object.keys(TEMPLATE_KINDS)) {
    const s = (t.kinds[k]?.subject ?? "").trim();
    const l = (t.kinds[k]?.lead ?? "").trim();
    if (s || l) kinds[k] = { subject: s, lead: l };
  }
  return { kinds, signoff: (t.signoff ?? "").trim() };
}

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function EmailTemplatesPage() {
  const { tenantId } = Route.useParams();
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const canManage = ws && (ws.role === "owner" || ws.role === "admin");
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["ws", tenantId, "email-templates"], queryFn: () => getEmailTemplates({ data: { tenantId } }), enabled: Boolean(canManage) });
  if (!ws) return <Loading />;
  if (!canManage) return <EmptyState icon={PenLine} title="For owners and admins" description="Only this workspace's owners and admins can change the wording of notification emails." />;
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2"><Link to="/w/$tenantId/settings" params={{ tenantId }}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />Settings</Link></Button>
      <PageHeader title="Email wording" description="Change the subject and opening line of each notification email, and add a sign-off to all of them. Anything left blank uses the standard wording. Push notifications and the inbox aren't affected." />
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <Editor tenantId={tenantId} saved={data.templates} />}
    </div>
  );
}

function Editor({ tenantId, saved }) {
  const [draft, setDraft] = useState(saved);
  const [kind, setKind] = useState("mention");
  const lastField = useRef(null);
  const fields = { subject: useRef(null), lead: useRef(null) };
  const queryClient = useQueryClient();
  const problems = checkTemplates(draft);
  const dirty = !same(draft, saved);
  const debounced = useDebounced(draft, 400);
  const preview = useQuery({
    queryKey: ["ws", tenantId, "email-template-preview", kind, JSON.stringify(debounced)],
    queryFn: () => previewEmailTemplate({ data: { tenantId, kind, templates: debounced } }),
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: () => saveEmailTemplates({ data: { tenantId, templates: draft } }),
    onSuccess: async (r) => { setDraft(r.templates); await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "email-templates"] }); toast.success("Email wording saved. New emails use it from now on."); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  const t = draft.kinds[kind] ?? { subject: "", lead: "" };
  const setField = (field, value) => setDraft((d) => ({ ...d, kinds: { ...d.kinds, [kind]: { ...(d.kinds[kind] ?? { subject: "", lead: "" }), [field]: value } } }));
  const insert = (p) => {
    const field = lastField.current ?? "lead";
    const el = fields[field].current;
    const token = `{${p}}`;
    const value = t[field] ?? "";
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    setField(field, value.slice(0, start) + token + value.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length); });
  };
  const customised = (k) => Boolean(draft.kinds[k]?.subject?.trim() || draft.kinds[k]?.lead?.trim());

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_1fr]">
      <div className="space-y-6">
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-medium">Email</h2>
          <ul className="space-y-1" role="listbox" aria-label="Which email">
            {Object.entries(TEMPLATE_KINDS).map(([k, meta]) => (
              <li key={k} role="none">
                <button type="button" role="option" aria-selected={kind === k} onClick={() => setKind(k)}
                  className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted/60", kind === k && "bg-muted font-medium")}>
                  {meta.label}
                  <span className="flex gap-1">
                    {problems[k] && <Badge variant="destructive" className="text-[10px]">Needs a fix</Badge>}
                    {customised(k) && !problems[k] && <Badge variant="secondary" className="text-[10px]">Custom</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{TEMPLATE_KINDS[kind].label}</h2>
            {customised(kind) && <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setDraft((d) => { const kinds = { ...d.kinds }; delete kinds[kind]; return { ...d, kinds }; })}><RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden />Use standard wording</Button>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-subject">Subject</Label>
            <Input id="tpl-subject" ref={fields.subject} maxLength={TEMPLATE_LIMITS.subject} value={t.subject ?? ""} onFocus={() => { lastField.current = "subject"; }} onChange={(e) => setField("subject", e.target.value)} placeholder={preview.data?.standard.subject ? `Standard: ${preview.data.standard.subject}` : "Standard wording"} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-lead">Opening line</Label>
            <Textarea id="tpl-lead" ref={fields.lead} rows={3} maxLength={TEMPLATE_LIMITS.lead} value={t.lead ?? ""} onFocus={() => { lastField.current = "lead"; }} onChange={(e) => setField("lead", e.target.value)} placeholder={preview.data?.standard.lead ? `Standard: ${preview.data.standard.lead}` : "Standard wording"} />
            {kind === "invitation" && <p className="text-xs text-muted-foreground">How to accept and when the invitation expires are always added after this.</p>}
          </div>
          <div>
            <p className="mb-1.5 text-xs text-muted-foreground">Fill-ins for this email (click to add where you're typing):</p>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_KINDS[kind].placeholders.map((p) => (
                <Button key={p} type="button" size="sm" variant="outline" className="h-7 px-2 font-mono text-xs" title={PLACEHOLDER_HELP[p]} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(p)}>{`{${p}}`}</Button>
              ))}
            </div>
            <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
              {TEMPLATE_KINDS[kind].placeholders.map((p) => <li key={p}><span className="font-mono">{`{${p}}`}</span>: {PLACEHOLDER_HELP[p]}</li>)}
            </ul>
          </div>
          {problems[kind] && <ul role="alert" className="space-y-1 text-sm text-destructive">{problems[kind].map((m) => <li key={m}>{m}</li>)}</ul>}
        </Card>

        <Card className="space-y-1.5 p-4">
          <Label htmlFor="tpl-signoff" className="font-medium">Sign-off on every email</Label>
          <Textarea id="tpl-signoff" rows={2} maxLength={TEMPLATE_LIMITS.signoff} value={draft.signoff} onChange={(e) => setDraft((d) => ({ ...d, signoff: e.target.value }))} placeholder="For example: — The {workspace} team" />
          <p className="text-xs text-muted-foreground">Shown after the button. You can use {"{workspace}"}.</p>
          {problems.signoff && <ul role="alert" className="space-y-1 text-sm text-destructive">{problems.signoff.map((m) => <li key={m}>{m}</li>)}</ul>}
        </Card>

        <p className="text-xs text-muted-foreground">Links and email addresses can't be added, and the button, link, quoted text and footer always stay as they are, so members can trust these emails. The quiet-hours email keeps its standard wording. Changes are recorded in the activity log.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!dirty || Object.keys(problems).length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save email wording</Button>
          {dirty && <Button variant="ghost" disabled={save.isPending} onClick={() => setDraft(saved)}>Discard changes</Button>}
        </div>
      </div>

      <Card className="h-fit p-4 xl:sticky xl:top-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-medium">Preview</h2>
          {preview.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Updating preview" />}
        </div>
        {preview.error ? <ErrorState error={preview.error} onRetry={preview.refetch} /> : !preview.data ? <div className="h-[34rem] animate-pulse rounded-xl bg-muted/40" /> : (
          <div className="space-y-3">
            <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm"><span className="text-muted-foreground">Subject: </span><span className="font-medium">{preview.data.subject}</span></div>
            <Tabs defaultValue="html">
              <TabsList><TabsTrigger value="html">Email</TabsTrigger><TabsTrigger value="text">Plain text</TabsTrigger></TabsList>
              <TabsContent value="html"><iframe title={`Preview: ${preview.data.subject}`} sandbox="" srcDoc={preview.data.html} className="h-[34rem] w-full rounded-xl border border-border bg-white" /></TabsContent>
              <TabsContent value="text"><pre className="h-[34rem] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-4 text-sm">{preview.data.text}</pre></TabsContent>
            </Tabs>
            <p className="text-xs text-muted-foreground">With sample details. {Object.keys(preview.data.problems).length ? "Parts that need a fix show the standard wording." : ""}</p>
          </div>
        )}
      </Card>
    </div>
  );
}


