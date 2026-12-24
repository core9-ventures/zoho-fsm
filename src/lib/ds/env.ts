import "server-only";
import { z } from "zod";
import { env as fsmEnv } from "@/lib/env";

export { isProd } from "@/lib/env";

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

/** The settings only the DriveSense service pages use, on top of FSM's (all optional, with ds-job's defaults). */
const dsSchema = z.object({
  /** Only these email domains can be given a login. Empty = any. */
  ALLOWED_EMAIL_DOMAINS: list,
  /** Core9 staff by email domain: they see every client and fleet. Everyone else is a client's own user. */
  CORE9_DOMAINS: z
    .string()
    .optional()
    .transform((v) => v || "core9.ai,core9ventures.com")
    .pipe(list),
  /** Only these networks can open the portal (IPs or IPv4 CIDR). Empty = any. Not enforced by FSM's middleware. */
  ALLOWED_IPS: list,
});

const parsed = dsSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  throw new Error(`Invalid environment: ${issues}`);
}

export const env = { ...fsmEnv, ...parsed.data };
