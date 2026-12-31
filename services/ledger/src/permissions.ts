/**
 * Role permissions for spending (Sections 13, 39). Enforced on the server, never only in the UI.
 */
export type Role = 'owner' | 'admin' | 'editor' | 'reviewer' | 'viewer' | 'billing';

export type Action =
  | 'job.estimate'
  | 'job.reserve'
  | 'job.cancel'
  | 'overrun.approve'
  | 'credits.view'
  | 'credits.grant'
  | 'budget.manage'
  | 'audit.view';

const MATRIX: Record<Action, readonly Role[]> = {
  'job.estimate': ['owner', 'admin', 'editor'],
  'job.reserve': ['owner', 'admin', 'editor'],
  'job.cancel': ['owner', 'admin', 'editor'],
  'overrun.approve': ['owner', 'admin', 'billing'],
  'credits.view': ['owner', 'admin', 'editor', 'reviewer', 'viewer', 'billing'],
  'credits.grant': ['owner', 'admin'],
  'budget.manage': ['owner', 'admin', 'billing'],
  'audit.view': ['owner', 'admin', 'billing'],
};

export function roleAllows(role: Role, action: Action): boolean {
  return MATRIX[action].includes(role);
}

export const PERMISSION_MATRIX = MATRIX;
