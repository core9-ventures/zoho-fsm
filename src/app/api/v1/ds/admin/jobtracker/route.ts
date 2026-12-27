import { route } from "@/lib/ds/api";
import { BadRequestError } from "@/lib/ds/errors";
import { addCompany, importJobTracker, integrationStatus } from "@/modules/ds/integrations";

const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

/** GET /api/v1/admin/jobtracker — last import and whether the automatic pull is on. */
export const GET = route({ access: superAdmin }, async ({ db, user }) => (await integrationStatus(db, user.client.key)).jobTracker);

/** PATCH /api/v1/admin/jobtracker {company}: that Job Tracker company belongs to this client; its rows are taken from the next upload. */
export const PATCH = route({ access: superAdmin }, async ({ db, user, req }) => {
  const { company } = (await req.json().catch(() => ({}))) as { company?: unknown };
  if (typeof company !== "string" || !company.trim() || company.length > 120) throw new BadRequestError("Choose a company from the file.");
  return { companies: await addCompany(db, user.client, company.trim()) };
});

/**
 * POST /api/v1/admin/jobtracker (multipart: file = the Job Tracker .xlsx export, up to 50 MB) — adds new service and
 * installation records for this client; returns {added, duplicatesMarked, skippedOtherCompanies, notInFleet, from, to}.
 */
export const POST = route({ access: superAdmin, rateLimitPerMinute: 10 }, async ({ db, user, req }) => {
  const file = (await req.formData()).get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose the Job Tracker export (.xlsx).");
  if (file.size > 50 * 1024 * 1024) throw new BadRequestError("The file can be at most 50 MB.");
  return importJobTracker(db, user.client, Buffer.from(await file.arrayBuffer()), user.fullName);
});
