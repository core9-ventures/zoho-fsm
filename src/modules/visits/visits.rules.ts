import type { WorkOrderStatus } from "@prisma/client";
import type { VisitState } from "./visits.schema";

/** Where a planned visit stands. A job that was cancelled, or taken off the board, leaves the visit waiting again. */
export function stateOf(assigned: boolean, recordStatus: string, job: WorkOrderStatus | null | undefined): VisitState {
  if (recordStatus === "In progress") return "WORKING";
  if (!assigned) return "WAITING";
  if (job === undefined) return "GIVEN";
  if (job === null || job === "CANCELLED" || job === "NEW") return "WAITING";
  if (job === "COMPLETED" || job === "CLOSED") return "DONE";
  return job === "IN_PROGRESS" || job === "ON_HOLD" ? "WORKING" : "GIVEN";
}
