import { queryOptions, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { staffCan } from "@/lib/staff";
import { getMyStaffRole } from "@/lib/staff-fns";

export const staffQuery = queryOptions({ queryKey: ["staff", "me"], queryFn: () => getMyStaffRole(), staleTime: 60_000 });

/** The signed-in person's staff role. Base44 admins are administrators without asking the server. */
export function useStaff() {
  const { user } = useAuth();
  const isAppAdmin = user?.role === "admin";
  const q = useQuery({ ...staffQuery, enabled: Boolean(user) && !isAppAdmin });
  const role = isAppAdmin ? "admin" : (q.data?.role ?? null);
  return { role, can: (permission) => staffCan(role, permission), pending: Boolean(user) && !isAppAdmin && q.isPending };
}
