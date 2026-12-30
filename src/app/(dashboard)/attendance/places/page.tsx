import type { Metadata } from "next";
import { PlacesClient } from "./places-client";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { attendanceService } from "@/modules/attendance";

export const metadata: Metadata = { title: "Work places" };

/** The offices, depots and plants where technicians mark attendance, and who works at each. */
export default async function WorkPlacesPage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/attendance");
  const db = dbFor(user);
  const [places, team] = await Promise.all([attendanceService.places(db), attendanceService.team(db, user)]);
  return <PlacesClient places={places} team={team.map((t) => ({ id: t.id, name: t.name }))} />;
}
