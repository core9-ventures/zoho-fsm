import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { JobView } from "./job-client";
import { BackLink } from "@/components/layout/keep-place";
import { dbFor, requirePermission, requireRole, requireUser } from "@/lib/auth";
import { NotFoundError } from "@/lib/errors";
import { fieldService } from "@/modules/field";
import { photoChangesService } from "@/modules/photo-changes";

export const metadata: Metadata = { title: "Job" };

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  requireRole(user, ["TECHNICIAN"]);
  requirePermission(user, "field:view");
  const db = dbFor(user);
  const [job, parts, changes] = await Promise.all([
    fieldService.job(db, user, id).catch((e) => {
      if (e instanceof NotFoundError) notFound();
      throw e;
    }),
    fieldService.partOptions(db),
    photoChangesService.states(db, "WORK_ORDER", id),
  ]);

  return (
    <div className="space-y-4">
      <BackLink href="/my-jobs" label="My jobs" />
      <JobView job={job} parts={parts} changes={changes} />
    </div>
  );
}
