import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bell, CheckCheck, Loader2 } from "lucide-react";
import { useState } from "react";
import { EmailSettingsButton } from "@/components/studio/EmailSettings";
import { InboxRow, useMarkInbox } from "@/components/studio/Inbox";
import { MyHistoryExport } from "@/components/studio/NotificationExport";
import { EmptyState, ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { INBOX } from "@/lib/inbox";
import { inboxQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/inbox")({
  head: () => ({ meta: [{ title: "Inbox · Advarix Studio" }] }),
  component: InboxPage,
});

function InboxPage() {
  const { tenantId } = Route.useParams();
  const [show, setShow] = useState("all");
  const list = useInfiniteQuery(inboxQuery(tenantId, show === "unread"));
  const mark = useMarkInbox(tenantId);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = list.data?.pages[0]?.unread ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inbox"
        description={`Everything that needs you in this workspace. Read notifications are cleared after ${INBOX.KEEP_READ_DAYS} days.`}
        actions={<div className="flex flex-wrap gap-2"><MyHistoryExport tenantId={tenantId} /><EmailSettingsButton tenantId={tenantId} /></div>}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup type="single" variant="outline" value={show} onValueChange={(v) => v && setShow(v)} aria-label="Show">
          <ToggleGroupItem value="all" className="px-3 text-sm">All</ToggleGroupItem>
          <ToggleGroupItem value="unread" className="px-3 text-sm">Unread{unread > 0 ? ` (${unread > INBOX.UNREAD_CAP ? `${INBOX.UNREAD_CAP}+` : unread})` : ""}</ToggleGroupItem>
        </ToggleGroup>
        <Button variant="outline" size="sm" disabled={!unread || mark.isPending} onClick={() => mark.mutate({ all: true, read: true })}>
          <CheckCheck className="mr-1 h-4 w-4" /> Mark all read
        </Button>
      </div>
      {list.isPending ? <Loading /> : list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : items.length === 0 ? (
        <EmptyState icon={Bell} title={show === "unread" ? "No unread notifications" : "Nothing here yet"} description="Mentions, replies, task assignments, reviewer feedback and tasks coming due show up here, whatever your email and push settings." />
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border">
            {items.map((item) => <InboxRow key={item.id} item={item} tenantId={tenantId} />)}
          </ul>
        </Card>
      )}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {list.isFetchingNextPage && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Show older
          </Button>
        </div>
      )}
    </div>
  );
}
