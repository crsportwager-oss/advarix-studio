import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AtSign, Bell, CalendarClock, CheckCheck, ClipboardCheck, MessageSquareReply, MessagesSquare, PlugZap, Siren } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { buzz, newestUnread, playChime, readInAppAlerts } from "@/lib/in-app-alerts";
import { timeAgo, unreadLabel } from "@/lib/inbox";
import { markInbox } from "@/lib/inbox-fns";
import { inboxSummaryQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const KIND_ICON = { mention: AtSign, reply: MessageSquareReply, assignment: ClipboardCheck, review_feedback: MessagesSquare, due_reminder: CalendarClock, escalation: Siren, ad_connection: PlugZap };

/** Marks items read or unread and refreshes the bell and the inbox lists. */
export function useMarkInbox(tenantId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args) => markInbox({ data: { tenantId, ...args } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "inbox"] }),
    onError: (e) => toast.error(friendlyError(e)),
  });
}

/** One inbox row. Opening it marks it read and goes to the page it's about. */
export function InboxRow({ item, tenantId, onOpen, compact = false }) {
  const navigate = useNavigate();
  const mark = useMarkInbox(tenantId);
  const Icon = KIND_ICON[item.kind] ?? Bell;
  const open = () => {
    if (!item.read) mark.mutate({ ids: [item.id], read: true });
    onOpen?.();
    navigate({ href: item.url });
  };
  return (
    <li className={cn("group relative flex gap-3 px-4 py-3 transition-colors hover:bg-muted/50", !item.read && "bg-primary/5")}>
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", item.read ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary")}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <button type="button" onClick={open} className={cn("min-w-0 flex-1 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring", compact && "pr-4")}>
        <span className={cn("block text-sm", item.read ? "text-foreground/90" : "font-semibold")}>{item.title}</span>
        {item.body && <span className={cn("block text-sm text-muted-foreground", compact ? "line-clamp-1" : "line-clamp-2")}>{item.body}</span>}
        <span className="mt-0.5 block text-xs text-muted-foreground"><time dateTime={item.lastAt}>{timeAgo(item.lastAt)}</time>{!item.read && <span className="sr-only"> · unread</span>}</span>
      </button>
      {!compact && (
        <Button size="sm" variant="ghost" className="relative z-10 h-8 shrink-0 self-center opacity-70 group-hover:opacity-100" disabled={mark.isPending} onClick={() => mark.mutate({ ids: [item.id], read: !item.read })}>
          {item.read ? "Mark unread" : "Mark read"}
        </Button>
      )}
      {compact && !item.read && <span aria-hidden className="absolute right-4 top-4 h-2 w-2 rounded-full bg-primary" />}
    </li>
  );
}

/** The bell in the top bar: unread count, the latest few items, and a link to the full inbox. */
/** Chime and/or buzz when something new arrives while the app is open and visible, if this browser asked for it. */
function useInAppAlerts(data) {
  const seen = useRef(null);
  useEffect(() => {
    if (!data) return;
    const newest = newestUnread(data.items);
    const first = seen.current === null;
    const fresh = !first && newest && newest > seen.current;
    if (newest > (seen.current ?? "")) seen.current = newest;
    if (first) { seen.current = newest || ""; return; }
    if (!fresh || data.quiet || document.visibilityState !== "visible") return;
    const prefs = readInAppAlerts();
    if (prefs.sound) playChime();
    if (prefs.vibrate) buzz();
  }, [data]);
}

export function NotificationBell({ tenantId }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery(inboxSummaryQuery(tenantId));
  const mark = useMarkInbox(tenantId);
  const unread = data?.unread ?? 0;
  useInAppAlerts(data);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unreadLabel(unread)} unread` : "Notifications"}>
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span aria-hidden className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">{unreadLabel(unread)}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} aria-labelledby="inbox-pop-h" className="w-[min(24rem,calc(100vw-1.5rem))] p-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 id="inbox-pop-h" className="font-medium">Notifications</h2>
          {unread > 0 && <Button size="sm" variant="ghost" className="h-7" disabled={mark.isPending} onClick={() => mark.mutate({ all: true, read: true })}><CheckCheck className="mr-1 h-3.5 w-3.5" /> Mark all read</Button>}
        </div>
        {!data ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : data.items.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <Bell className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden />
            <p className="mt-2 text-sm font-medium">You're all caught up</p>
            <p className="text-sm text-muted-foreground">Mentions, replies, assignments, reviewer feedback and due tasks show up here.</p>
          </div>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto">
            {data.items.map((item) => <InboxRow key={item.id} item={item} tenantId={tenantId} compact onOpen={() => setOpen(false)} />)}
          </ul>
        )}
        <div className="border-t border-border p-2">
          <Button asChild variant="ghost" size="sm" className="w-full"><Link to="/w/$tenantId/inbox" params={{ tenantId }} onClick={() => setOpen(false)}>See all notifications</Link></Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
