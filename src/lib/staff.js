// Advarix Studio staff roles (pricing v2.1, Section 23). Full administrators are the Base44 app's admins;
// support and finance staff are added by an administrator. Pure, tested directly.

export const STAFF_ROLES = ["support", "finance"];
export const ROLE_LABELS = { admin: "Administrator", finance: "Finance", support: "Support" };

/** What each role may do. Administrators may do everything. */
const GRANTS = {
  "support.view": ["support"],
  "pricing.view": ["finance"],
  "pricing.edit": ["finance"],
  "refunds.view": ["finance", "support"],
  "refunds.manage": ["finance"],
  "tax.view": ["finance"],
};

export function staffCan(role, permission) {
  if (role === "admin") return true;
  return Boolean(role && GRANTS[permission]?.includes(role));
}

/** Everything a role may do, for showing the right admin pages. */
export const staffPermissions = (role) => Object.fromEntries([...Object.keys(GRANTS), "admin.only"].map((p) => [p, p === "admin.only" ? role === "admin" : staffCan(role, p)]));
