import type { Metadata } from "next";
import { AttendanceClient } from "./attendance-client";
import { dbFor, requirePermission, requireRole, requireUser } from "@/lib/auth";
import { attendanceService } from "@/modules/attendance";

export const metadata: Metadata = { title: "Attendance" };

/** The technician marks where and when they work: a picture of themselves and their location, at the start and at the end. */
export default async function MyAttendancePage() {
  const user = await requireUser();
  requireRole(user, ["TECHNICIAN"]);
  requirePermission(user, "field:view");
  return <AttendanceClient me={await attendanceService.mine(dbFor(user), user)} />;
}
