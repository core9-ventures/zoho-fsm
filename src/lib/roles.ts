/** Role helpers shared by middleware (edge), server and client code. No server imports here. */
export const ROLES = ["SUPER_ADMIN", "ADMIN", "DISPATCHER", "TECHNICIAN", "CUSTOMER", "GATE_STAFF", "MASTER_ADMIN", "STANDARD_USER", "VIEWER"] as const;
export type AppRole = (typeof ROLES)[number];

/**
 * The super admins: FSM Admins without a custom role (Super Admin in the DriveSense service). Only they approve a record
 * after a hold and move vehicles between fleets and clients.
 */
export const isTopAdmin = (u: { role: string; customRoleId?: string | null }) => (u.role === "ADMIN" || u.role === "SUPER_ADMIN") && !u.customRoleId;

export const STAFF: AppRole[] = ["ADMIN", "DISPATCHER"];

export const ROLE_LABEL: Record<AppRole, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  DISPATCHER: "Dispatcher",
  TECHNICIAN: "Technician",
  CUSTOMER: "Customer",
  GATE_STAFF: "ND technician",
  MASTER_ADMIN: "Master Admin (DriveSense)",
  STANDARD_USER: "Standard User (DriveSense)",
  VIEWER: "Viewer (DriveSense)",
};

/** The DriveSense service (ds-job) roles: they use only the /ds pages. */
export const DS_ONLY: AppRole[] = ["MASTER_ADMIN", "STANDARD_USER", "VIEWER"];

/** The office and the clients' own people start on Home; people in the field start on their work. */
export const HOME_ROLES: AppRole[] = ["SUPER_ADMIN", "ADMIN", "DISPATCHER", "MASTER_ADMIN", "VIEWER"];

/** Where each role lands after sign-in. */
export function homeFor(role: AppRole): string {
  switch (role) {
    case "TECHNICIAN":
      return "/my-jobs";
    case "CUSTOMER":
      return "/portal";
    case "GATE_STAFF":
      return "/nd/chat";
    case "STANDARD_USER":
      return "/ds";
    default:
      return "/home";
  }
}
