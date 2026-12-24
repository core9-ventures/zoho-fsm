/**
 * The DriveSense role names (Field Serve Module, "User roles"): seven departments with three levels each, plus the
 * transporter role, so one person has the same role in both portals.
 *
 * The portal's access still comes from its four roles and the permission flags. A role title is a ready-made
 * combination of them: picking one sets both, and the permissions can still be adjusted per person afterwards.
 *   Admin   = everything in the department plus managing users
 *   Advance = create, edit, approve and export
 *   Team    = view and create field records
 * Invoicing stays with Core9's own admins (Master / Super Admin), so no department role includes it.
 */
import type { AppRole } from "./roles";

export const LEVELS = ["Admin", "Advance", "Team"] as const;
export type Level = (typeof LEVELS)[number];

export const DEPARTMENTS = [
  { key: "Support", label: "Support", names: ["Support_Admin", "Support_Team_Advance", "Support_Team"] },
  {
    key: "Field Operations",
    label: "Field Operations",
    names: ["Field_Operations_Admin", "Field Operations_Advance", "Field Operations_Team"],
  },
  {
    key: "Non-dedicated",
    label: "Non-dedicated",
    names: ["Non_dedicated_Admin", "Non_dedicated_Advance", "Non_dedicated_Team"],
  },
  { key: "Dev Team", label: "Dev Team", names: ["Dev_Team_Admin", "Dev_Team_Advance", "Dev_Team"] },
  {
    key: "Business Development",
    label: "Business Development",
    names: ["Business_Development_Admin", "Business_Development_Advance", "Business_Development_Team"],
  },
  {
    key: "Data Analytics",
    label: "Data Analytics",
    names: ["Data_Analytics_Admin", "Data_Analytics_Advance", "Data_Analytics_Team"],
  },
  {
    key: "Control Tower",
    label: "Control Tower",
    names: ["Control_Tower_Admin", "Control_Tower_Advance", "Control_Tower_Team"],
  },
] as const;

export const TRANSPORTER_TITLE = "Non_dedicated_Transporter";
/**
 * A person at the client (Unilever, Nestle…). DriveSense has no client role, so this one is the portal's own, with the
 * fewest rights, like the transporter role: view only, no downloads. Which client and fleets they see is set on the user.
 */
export const CLIENT_TITLE = "Client_Viewer";

/** The 22 DriveSense role names in their order, then the transporter and the client role. */
export const ROLE_TITLES: string[] = [
  ...DEPARTMENTS.flatMap((d) => d.names as readonly string[]),
  TRANSPORTER_TITLE,
  CLIENT_TITLE,
];

export const isRoleTitle = (t: string | null | undefined): t is string => !!t && ROLE_TITLES.includes(t);

export const levelOf = (title: string): Level | "Transporter" | "Client" => {
  if (title === TRANSPORTER_TITLE) return "Transporter";
  if (title === CLIENT_TITLE) return "Client";
  const t = title.toLowerCase();
  if (t.endsWith("_admin")) return "Admin";
  if (t.endsWith("_advance")) return "Advance";
  return "Team"; // "…_Team", "Dev_Team" and every other Team level
};

export const departmentOf = (title: string) =>
  DEPARTMENTS.find((d) => (d.names as readonly string[]).includes(title))?.key;

/** The portal role and permission flags a role title stands for. */
export function accessFor(title: string): { role: AppRole; perms: string[] } {
  switch (levelOf(title)) {
    case "Admin":
      return { role: "STANDARD_USER", perms: ["create", "pics", "inventory", "approve", "export", "users"] };
    case "Advance":
      return { role: "STANDARD_USER", perms: ["create", "pics", "inventory", "approve", "export"] };
    case "Team":
      return { role: "STANDARD_USER", perms: ["create", "pics"] };
    default:
      return { role: "VIEWER", perms: [] }; // a transporter sees its own vehicles only (limit set under Transporters)
  }
}

/** Menu a role title gets: Support and Control Tower staff work the tampering cases and vehicles. */
export const SUPPORT_DEPARTMENTS = ["Support", "Control Tower"];
export const supportStaff = (title: string | null | undefined) =>
  isRoleTitle(title) &&
  levelOf(title) !== "Admin" &&
  levelOf(title) !== "Transporter" &&
  SUPPORT_DEPARTMENTS.includes(departmentOf(title) ?? "");

/** Pakistan mobile: accepts 03XX…, 3XX…, 92XX… or +92XX… and returns +92XXXXXXXXXX, or null when it is not one. */
export function pkMobile(raw: string | null | undefined) {
  const d = (raw ?? "").replace(/[^\d]/g, "");
  const n = d.startsWith("92") ? d.slice(2) : d.startsWith("0") ? d.slice(1) : d;
  return /^3\d{9}$/.test(n) ? `+92${n}` : null;
}
