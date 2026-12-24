import "server-only";
import { z } from "zod";
import { systemDb } from "@/lib/ds/db";
import { env } from "@/lib/ds/env";
import { BadRequestError } from "@/lib/ds/errors";

/*
 * ds-job's access requests (modules/users requestAccess), on FSM: someone without a login asks for one; a Core9 admin
 * approves it on /ds/users › Access requests (usersService.decideRequest), which creates an FSM User of Core9's company.
 * Sign-in itself is FSM's (/login).
 */

export const accessRequestSchema = z.object({
  email: z.string().trim().email("Enter your work email").max(200),
  name: z.string().trim().min(2, "Enter your name").max(120),
  note: z.string().trim().max(500).optional(),
});
export type AccessRequestInput = z.infer<typeof accessRequestSchema>;

const db = () => systemDb("ds-access-request");

/** The FSM company that owns the DriveSense clients (Core9's), or null when no client has been imported yet. */
async function dsCompanyId(): Promise<string | null> {
  const c = await db().customer.findFirst({
    where: { legacyId: { not: null } },
    select: { companyId: true },
    orderBy: { createdAt: "asc" },
  });
  return c?.companyId ?? null;
}

function assertDomain(email: string) {
  const allowed = env.ALLOWED_EMAIL_DOMAINS;
  if (allowed.length && !allowed.includes(email.split("@")[1] ?? ""))
    throw new BadRequestError(`Only these email domains can be given a login: ${allowed.join(", ")}.`, {
      email: ["Domain not allowed"],
    });
}

export const accessService = {
  /**
   * Anonymous, so it never says whether the email already has a login: a pending request is updated, a declined one
   * is opened again, and an existing user changes nothing.
   */
  async requestAccess(input: AccessRequestInput) {
    const email = input.email.trim().toLowerCase();
    assertDomain(email);
    const companyId = await dsCompanyId();
    if (!companyId) return;
    if (await db().user.findFirst({ where: { companyId, email }, select: { id: true } })) return;
    const ex = await db().accessRequest.findFirst({ where: { companyId, email } });
    const data = { name: input.name.trim(), note: input.note?.trim() || null };
    if (!ex) await db().accessRequest.create({ data: { companyId, email, ...data } });
    else if (ex.status !== "Approved")
      await db().accessRequest.update({
        where: { id: ex.id },
        data: { ...data, status: "Pending", decidedAt: null, decidedBy: null },
      });
  },
};
