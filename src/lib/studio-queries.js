import { queryOptions } from "@tanstack/react-query";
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
