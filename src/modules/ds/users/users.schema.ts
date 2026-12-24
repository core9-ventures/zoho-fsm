import { z } from "zod";
import { PERM_KEYS } from "@/lib/ds/permissions";
import { pkMobile, ROLE_TITLES } from "@/lib/ds/role-titles";
import { ROLES } from "@/lib/ds/roles";

/** Add or edit a person (legacy users.js:89-118 userForm/saveUser). */
export const userSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  fullName: z.string().trim().min(2, "Enter the person's name").max(120),
  firstName: z.string().trim().max(60).optional().or(z.literal("")),
  lastName: z.string().trim().max(60).optional().or(z.literal("")),
  /** Optional sign-in name; the email always works too. */
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,30}$/, "Use 3 to 30 letters, digits, dots, dashes or underscores")
    .optional()
    .or(z.literal("")),
  mobile: z
    .string()
    .trim()
    .max(20)
    .refine((v) => !v || pkMobile(v), "Enter a Pakistan mobile, e.g. 0300 1234567")
    .optional()
    .or(z.literal("")),
  /** The DriveSense role name; picking one sets the role and permissions below. */
  roleTitle: z
    .enum(ROLE_TITLES as [string, ...string[]])
    .nullable()
    .optional(),
  role: z.enum(ROLES),
  /** null = role defaults; a list = their own permissions. */
  perms: z.array(z.enum(PERM_KEYS as [string, ...string[]])).nullable(),
  clients: z.array(z.string().max(20)).max(50).default([]),
  transporters: z.array(z.string().max(120)).max(200).default([]),
  /** A client user's fleets, "client:fleet" (lib/client-access). None = they see no vehicles. Unused for Core9 staff. */
  fleets: z.array(z.string().max(80)).max(200).default([]),
  hiddenPages: z.array(z.string().max(30)).max(30).default([]),
  hiddenFields: z.array(z.string().max(30)).max(20).default([]),
  hiddenWidgets: z.array(z.string().max(40)).max(200).default([]),
  note: z.string().trim().max(500).optional().or(z.literal("")),
});
export type UserInput = z.infer<typeof userSchema>;

/** Old portal temporary password format (server.js): XXXX-XXXXX-XXXXX, letters and digits, no look-alikes. */
export function tempPassword(rand: (n: number) => number = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n) {
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const D = "23456789";
  const all = L + D;
  for (;;) {
    const part = (n: number) => Array.from({ length: n }, () => all[rand(all.length)]).join("");
    const p = `${part(4)}-${part(5)}-${part(5)}`;
    if (/[A-Z]/.test(p) && /[0-9]/.test(p)) return p;
  }
}
