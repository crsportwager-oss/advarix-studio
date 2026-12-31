import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, BellRing, CheckCircle2, CornerDownRight, FileImage, Loader2, MessagesSquare, Pencil, Trash2, Undo2 } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { COLLAB } from "@/lib/collab";
import { addComment, deleteComment, editComment, setThreadResolved, setThreadSnooze } from "@/lib/collab-fns";
import { SNOOZE } from "@/lib/notify";
import { commentsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const WHOLE = "__project";
const when = (iso) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const initials = (s) => String(s).replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

/** Plain text with mentions of current members highlighted. Never renders HTML from the comment. */
export function CommentBody({ body, mentions = [], me }) {
  const parts = useMemo(() => {
    if (!mentions.length) return [body];
    const escaped = mentions.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return body.split(new RegExp(`(@(?:${escaped.join("|")}))`, "gi"));
  }, [body, mentions]);
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {parts.map((p, i) => (i % 2 === 1
        ? <span key={i} className={cn("rounded px-0.5 font-medium text-primary", p.slice(1).toLowerCase() === me && "bg-primary/15")}>{p}</span>
        : <span key={i}>{p}</span>))}
    </p>
  );
}

/** A textarea that suggests members after "@" and inserts their address. */
export function MentionInput({ value, onChange, members, me, placeholder, autoFocus, onSubmit, id: givenId }) {
  const autoId = useId();
  const id = givenId ?? `mention${autoId.replace(/:/g, "")}`;
  const ref = useRef(null);
  const [query, setQuery] = useState(null);
  const [active, setActive] = useState(0);
  const matches = query === null ? [] : members.filter((m) => m !== me && m.includes(query.toLowerCase())).slice(0, 6);

  const sync = (text, caret) => {
    const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
    setQuery(m ? m[2] : null);
    setActive(0);
  };
  const pick = (email) => {
    const el = ref.current;
    const caret = el.selectionStart;
    const before = value.slice(0, caret).replace(/@([^\s@]*)$/, `@${email} `);
    const next = before + value.slice(caret);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  };
  const onKeyDown = (e) => {
    if (matches.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(matches[active]); return; }
      if (e.key === "Escape") { setQuery(null); return; }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(); }
  };
  return (
    <div className="relative">
      <Textarea
        id={id} ref={ref} value={value} rows={3} autoFocus={autoFocus} placeholder={placeholder} maxLength={COLLAB.MAX_BODY}
        aria-autocomplete="list" aria-controls={matches.length > 0 ? `${id}-mentions` : undefined} aria-activedescendant={matches.length > 0 ? `${id}-mention-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); sync(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown} onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
      {matches.length > 0 && (
        <ul id={`${id}-mentions`} role="listbox" aria-label="Mention a member" className="absolute left-0 top-full z-20 mt-1 w-72 overflow-hidden rounded-lg border border-border bg-popover py-1 text-sm shadow-lg">
          {matches.map((m, i) => (
            <li key={m} id={`${id}-mention-${i}`} role="option" aria-selected={i === active}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(m); }} className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left", i === active && "bg-secondary")}>
                <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary text-[10px] font-medium">{initials(m)}</span>{m}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CommentsPanel({ tenantId, projectId }) {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery(commentsQuery(tenantId, projectId));
  const [show, setShow] = useState("open");
  const [assetFilter, setAssetFilter] = useState("all");
  const [body, setBody] = useState("");
  const [about, setAbout] = useState(WHOLE);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "comments"] });

  const post = useMutation({
    mutationFn: () => addComment({ data: { tenantId, projectId, body, assetId: about === WHOLE ? null : about } }),
    onSuccess: async () => { setBody(""); await refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { threads, members, assets, me, canComment } = data;
  const assetName = Object.fromEntries(assets.map((a) => [a.id, a.name]));
  const shown = threads.filter((t) => (show === "all" || (show === "open" ? !t.resolved_at : t.resolved_at))
    && (assetFilter === "all" || (assetFilter === WHOLE ? !t.asset_id : t.asset_id === assetFilter)));
  const openCount = threads.filter((t) => !t.resolved_at).length;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0">
        {canComment ? (
          <form className="mb-6 rounded-xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); post.mutate(); }}>
            <label htmlFor="new-comment" className="sr-only">New comment</label>
            <MentionInput id="new-comment" value={body} onChange={setBody} members={members} me={me} placeholder="Start a thread. Type @ to mention someone." onSubmit={() => body.trim() && post.mutate()} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Select value={about} onValueChange={setAbout}>
                <SelectTrigger className="h-9 w-56" aria-label="What the comment is about"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={WHOLE}>About the whole project</SelectItem>
                  {assets.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <span className="text-xs text-muted-foreground">Mentioned members see it in My work.</span>
              <Button type="submit" className="ml-auto" disabled={!body.trim() || post.isPending}>{post.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Comment</Button>
            </div>
          </form>
        ) : (
          <p className="mb-6 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Your role can read comments but not write them.</p>
        )}

        {shown.length === 0 ? (
          <EmptyState icon={MessagesSquare} title={threads.length ? "Nothing here" : "No comments yet"} description={threads.length ? "No threads match this view." : "Use comments to discuss this project with your team."} />
        ) : (
          <ul className="space-y-4">
            {shown.map((t) => <Thread key={t.id} thread={t} tenantId={tenantId} projectId={projectId} me={me} members={members} assetName={assetName} canComment={canComment} onChange={refresh} />)}
          </ul>
        )}
      </div>

      <aside aria-label="Comment filters" className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Show</p>
          <div className="flex flex-col gap-1">
            {[["open", `Open (${openCount})`], ["resolved", `Resolved (${threads.length - openCount})`], ["all", "All threads"]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setShow(k)} aria-pressed={show === k} className={cn("rounded-md px-2 py-1.5 text-left text-sm", show === k ? "bg-secondary font-medium" : "text-muted-foreground hover:bg-secondary/50")}>{l}</button>
            ))}
          </div>
          <p className="mb-2 mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">About</p>
          <Select value={assetFilter} onValueChange={setAssetFilter}>
            <SelectTrigger aria-label="Filter by asset"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everything</SelectItem>
              <SelectItem value={WHOLE}>The whole project</SelectItem>
              {assets.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <p className="px-1 text-xs text-muted-foreground">Comments are visible to everyone in the workspace. Outside reviewers never see them; use a review link to ask clients.</p>
      </aside>
    </div>
  );
}

const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
const snoozeText = (until) => (until === "forever" ? "Snoozed" : `Snoozed until ${new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(until))}`);

/** Snooze reply notifications from one thread, for you only. Mentions of you still notify. */
function SnoozeMenu({ thread, tenantId, onChange }) {
  const snooze = useMutation({
    mutationFn: (option) => setThreadSnooze({ data: { tenantId, commentId: thread.id, option, timeZone: browserZone() } }),
    onSuccess: async (r) => { toast.success(r.snoozed_until ? `${snoozeText(r.snoozed_until)}. You'll still hear about @mentions.` : "Thread unsnoozed."); await onChange(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const until = thread.snoozed_until;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className={cn("h-7", until && "text-primary")} disabled={snooze.isPending} aria-label={until ? `${snoozeText(until)}. Change snooze` : "Snooze this thread"}>
          <BellOff className="mr-1 h-3.5 w-3.5" aria-hidden /> {until ? snoozeText(until) : "Snooze"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">No emails or push for replies here. They still go to your inbox, already read. @mentions of you still notify.</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {Object.entries(SNOOZE).map(([k, o]) => <DropdownMenuItem key={k} onSelect={() => snooze.mutate(k)}>{o.label}</DropdownMenuItem>)}
        {until && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => snooze.mutate("off")}><BellRing className="mr-2 h-4 w-4" aria-hidden /> Unsnooze</DropdownMenuItem></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Thread({ thread, tenantId, projectId, me, members, assetName, canComment, onChange }) {
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const resolve = useMutation({
    mutationFn: (resolved) => setThreadResolved({ data: { tenantId, commentId: thread.id, resolved } }),
    onSuccess: onChange,
    onError: (e) => toast.error(friendlyError(e)),
  });
  const send = useMutation({
    mutationFn: () => addComment({ data: { tenantId, projectId, body: reply, parentId: thread.id } }),
    onSuccess: async () => { setReply(""); setReplying(false); await onChange(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const resolved = Boolean(thread.resolved_at);
  return (
    <li className={cn("rounded-xl border border-border", resolved && "opacity-75")}>
      <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        {thread.asset_id ? <span className="flex items-center gap-1"><FileImage className="h-3.5 w-3.5" /> {assetName[thread.asset_id] ?? "An asset no longer in this project"}</span> : <span>Whole project</span>}
        {resolved && <Badge variant="secondary" className="text-[10px]">Resolved by {thread.resolved_by}</Badge>}
        <div className="ml-auto" />
        {!thread.deleted_at && <SnoozeMenu thread={thread} tenantId={tenantId} onChange={onChange} />}
        {thread.can.resolve && (
          <Button size="sm" variant="ghost" className="h-7" disabled={resolve.isPending} onClick={() => resolve.mutate(!resolved)}>
            {resolved ? <><Undo2 className="mr-1 h-3.5 w-3.5" /> Reopen</> : <><CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Resolve</>}
          </Button>
        )}
      </div>
      <div className="space-y-4 p-4">
        <CommentItem c={thread} tenantId={tenantId} me={me} members={members} onChange={onChange} />
        {thread.replies.map((r) => (
          <div key={r.id} className="flex gap-2 pl-4 sm:pl-10">
            <CornerDownRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1"><CommentItem c={r} tenantId={tenantId} me={me} members={members} onChange={onChange} /></div>
          </div>
        ))}
        {canComment && !thread.deleted_at && (replying ? (
          <form className="pl-4 sm:pl-10" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
            <MentionInput value={reply} onChange={setReply} members={members} me={me} autoFocus placeholder={resolved ? "Replying reopens this thread." : "Reply…"} onSubmit={() => reply.trim() && send.mutate()} />
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => { setReplying(false); setReply(""); }}>Cancel</Button>
              <Button type="submit" size="sm" disabled={!reply.trim() || send.isPending}>Reply</Button>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setReplying(true)} className="pl-4 text-sm text-primary underline underline-offset-2 hover:decoration-2 sm:pl-10">Reply</button>
        ))}
      </div>
    </li>
  );
}

function CommentItem({ c, tenantId, me, members, onChange }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.body);
  const save = useMutation({
    mutationFn: () => editComment({ data: { tenantId, commentId: c.id, body: text } }),
    onSuccess: async () => { setEditing(false); await onChange(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteComment({ data: { tenantId, commentId: c.id } }),
    onSuccess: onChange,
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (c.deleted_at) return <p className="text-sm italic text-muted-foreground">This comment was deleted.</p>;
  return (
    <div className="flex gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium" aria-hidden>{initials(c.author_name)}</span>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium" title={c.author_email}>{c.author_email === me ? "You" : c.author_name}</span>
          <time dateTime={c.created_date} className="text-xs text-muted-foreground">{when(c.created_date)}</time>
          {c.edited_at && <span className="text-xs text-muted-foreground">(edited)</span>}
          <span className="ml-auto flex gap-1">
            {c.can.edit && !editing && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Edit comment" onClick={() => { setText(c.body); setEditing(true); }}><Pencil className="h-3.5 w-3.5" /></Button>}
            {c.can.remove && !editing && (
              <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Delete comment" disabled={remove.isPending}
                onClick={() => window.confirm(c.author_email === me ? "Delete your comment?" : `Delete ${c.author_name}'s comment?`) && remove.mutate()}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </span>
        </div>
        {editing ? (
          <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <MentionInput value={text} onChange={setText} members={members} me={me} autoFocus onSubmit={() => text.trim() && save.mutate()} />
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
              <Button type="submit" size="sm" disabled={!text.trim() || save.isPending}>Save</Button>
            </div>
          </form>
        ) : <CommentBody body={c.body} mentions={c.mentions} me={me} />}
      </div>
    </div>
  );
}
