import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { listAds } from "@/lib/ad-fns";
import { getAudioMixes } from "@/lib/audio-fns";
import { getLocalizations } from "@/lib/localize-fns";
import { getMusic } from "@/lib/music-fns";
import { getBilling, listCreditPacks } from "@/lib/billing-fns";
import { getCreateOptions, listGenerations } from "@/lib/job-fns";
import { getScript, getScriptsOverview } from "@/lib/script-fns";
import { getStoryboard, getStoryboards } from "@/lib/storyboard-fns";
import { getCharacterHistory, getCharacters } from "@/lib/character-fns";
import { getInfluencers } from "@/lib/influencer-fns";
import { getProducts } from "@/lib/product-fns";
import { getViralTests } from "@/lib/viral-fns";
import { getPlans, listPlansAdmin } from "@/lib/plan-fns";
import { getBudgets } from "@/lib/budget-fns";
import { getReview, listReviews } from "@/lib/review-fns";
import { getActivity, getSpendingAudit } from "@/lib/activity-fns";
import { getComments, getEmailSettings, getMyWork, getTasks } from "@/lib/collab-fns";
import { INBOX } from "@/lib/inbox";
import { getNotificationAnalytics } from "@/lib/notify-analytics-fns";
import { getInbox, getInboxSummary } from "@/lib/inbox-fns";
import { getNotificationPolicy } from "@/lib/notify-admin-fns";
import { getBriefs, listAssets } from "@/lib/library-fns";
import { listConsents, listLicences } from "@/lib/rights-fns";
import { getCredits, getMyWorkspaces, getProject, getWorkspace, listBrands, listMembers, listProjects } from "@/lib/server-fns";

// Query keys start with the workspace id, so switching workspaces never shows another workspace's cached data.
export const myWorkspacesQuery = queryOptions({ queryKey: ["me", "workspaces"], queryFn: () => getMyWorkspaces() });
export const workspaceQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "summary"], queryFn: () => getWorkspace({ data: { tenantId } }) });
export const projectsQuery = (tenantId, includeArchived = false) =>
  queryOptions({ queryKey: ["ws", tenantId, "projects", { includeArchived }], queryFn: () => listProjects({ data: { tenantId, includeArchived } }) });
export const projectQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId], queryFn: () => getProject({ data: { tenantId, projectId } }) });
export const brandsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "brands"], queryFn: () => listBrands({ data: { tenantId } }) });
export const membersQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "members"], queryFn: () => listMembers({ data: { tenantId } }) });
export const creditsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "credits"], queryFn: () => getCredits({ data: { tenantId } }), staleTime: 10_000 });

export const briefsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "briefs", projectId], queryFn: () => getBriefs({ data: { tenantId, projectId } }) });
// Preview links last an hour; refresh the list well before they expire.
export const assetsQuery = (tenantId, filters) =>
  queryOptions({ queryKey: ["ws", tenantId, "assets", filters], queryFn: () => listAssets({ data: { tenantId, ...filters } }), staleTime: 5 * 60_000, refetchInterval: 45 * 60_000 });
export const consentsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "consents"], queryFn: () => listConsents({ data: { tenantId } }) });
export const licencesQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "licences"], queryFn: () => listLicences({ data: { tenantId } }) });
// Generation previews are signed links too; refresh with the asset list's rhythm.
export const createOptionsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "create", projectId], queryFn: () => getCreateOptions({ data: { tenantId, projectId } }), staleTime: 5 * 60_000, refetchInterval: 45 * 60_000 });
export const generationsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "generations", projectId], queryFn: () => listGenerations({ data: { tenantId, projectId } }), staleTime: 5 * 60_000, refetchInterval: 45 * 60_000 });
export const billingQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "billing"], queryFn: () => getBilling({ data: { tenantId } }) });
// Platform-wide, not tied to a workspace.
export const creditPacksAdminQuery = queryOptions({ queryKey: ["admin", "credit-packs"], queryFn: () => listCreditPacks() });
export const plansQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "plans"], queryFn: () => getPlans({ data: { tenantId } }) });
export const plansAdminQuery = queryOptions({ queryKey: ["admin", "plans"], queryFn: () => listPlansAdmin() });
export const budgetsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "budgets"], queryFn: () => getBudgets({ data: { tenantId } }) });
export const reviewsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "reviews", projectId], queryFn: () => listReviews({ data: { tenantId, projectId } }) });
export const reviewQuery = (tenantId, linkId) =>
  queryOptions({ queryKey: ["ws", tenantId, "review", linkId], queryFn: () => getReview({ data: { tenantId, linkId } }) });
export const activityQuery = (tenantId, filters) =>
  infiniteQueryOptions({
    queryKey: ["ws", tenantId, "activity", filters],
    queryFn: ({ pageParam }) => getActivity({ data: { tenantId, ...filters, cursor: pageParam } }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
export const spendingAuditQuery = (tenantId, enabled) =>
  infiniteQueryOptions({
    queryKey: ["ws", tenantId, "spending-audit"],
    queryFn: ({ pageParam }) => getSpendingAudit({ data: { tenantId, beforeId: pageParam } }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextBeforeId ?? undefined,
    enabled,
  });
export const commentsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "comments"], queryFn: () => getComments({ data: { tenantId, projectId } }) });
export const adsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "ads"], queryFn: () => listAds({ data: { tenantId, projectId } }) });
export const tasksQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "tasks"], queryFn: () => getTasks({ data: { tenantId, projectId } }) });
export const myWorkQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "my-work"], queryFn: () => getMyWork({ data: { tenantId } }) });
export const notificationAnalyticsQuery = (tenantId, days) =>
  queryOptions({ queryKey: ["ws", tenantId, "notification-analytics", days], queryFn: () => getNotificationAnalytics({ data: { tenantId, days } }) });
export const inboxSummaryQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "inbox", "summary"], queryFn: () => getInboxSummary({ data: { tenantId } }), refetchInterval: INBOX.POLL_MS, refetchOnWindowFocus: true });
export const inboxQuery = (tenantId, unreadOnly) =>
  infiniteQueryOptions({
    queryKey: ["ws", tenantId, "inbox", "list", unreadOnly ? "unread" : "all"],
    queryFn: ({ pageParam }) => getInbox({ data: { tenantId, unreadOnly, ...(pageParam ? { cursor: pageParam } : {}) } }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
export const notificationPolicyQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "notification-policy"], queryFn: () => getNotificationPolicy({ data: { tenantId } }) });
export const emailSettingsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "email-settings"], queryFn: () => getEmailSettings({ data: { tenantId } }) });

// Scripts tab (Section 21).
export const scriptsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "scripts", projectId], queryFn: () => getScriptsOverview({ data: { tenantId, projectId } }) });
export const scriptQuery = (tenantId, scriptId, number = null) =>
  queryOptions({ queryKey: ["ws", tenantId, "scripts", "one", scriptId, number], queryFn: () => getScript({ data: { tenantId, scriptId, number } }) });
// Storyboard tab (Section 22).
export const storyboardsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "storyboards", projectId], queryFn: () => getStoryboards({ data: { tenantId, projectId } }) });
export const storyboardQuery = (tenantId, storyboardId) =>
  queryOptions({
    queryKey: ["ws", tenantId, "storyboards", "one", storyboardId],
    queryFn: () => getStoryboard({ data: { tenantId, storyboardId } }),
    // While a panel's video is being made, check every 10 seconds; each check also moves the job forward.
    refetchInterval: (q) => ((q.state.data?.storyboard.panels ?? []).some((p) => p.jobs.some((j) => j.stage === "final" && j.state === "running")) ? 10_000 : false),
  });
// Characters page (Section 23).
export const charactersQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "characters"], queryFn: () => getCharacters({ data: { tenantId } }) });
export const influencersQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "influencers"], queryFn: () => getInfluencers({ data: { tenantId } }) });
export const audioQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "audio"], queryFn: () => getAudioMixes({ data: { tenantId, projectId } }) });
export const localizeQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "languages"], queryFn: () => getLocalizations({ data: { tenantId, projectId } }) });
export const musicQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "music"], queryFn: () => getMusic({ data: { tenantId, projectId } }) });
export const shortsQuery = (tenantId, projectId) =>
  queryOptions({ queryKey: ["ws", tenantId, "project", projectId, "shorts"], queryFn: () => getViralTests({ data: { tenantId, projectId } }) });
export const productsQuery = (tenantId) =>
  queryOptions({ queryKey: ["ws", tenantId, "products"], queryFn: () => getProducts({ data: { tenantId } }) });
export const characterHistoryQuery = (tenantId, characterId) =>
  queryOptions({ queryKey: ["ws", tenantId, "characters", "history", characterId], queryFn: () => getCharacterHistory({ data: { tenantId, characterId } }) });
