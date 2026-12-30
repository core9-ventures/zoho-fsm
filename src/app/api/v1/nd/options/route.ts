import { route } from "@/lib/api";
import { may } from "@/lib/permissions";
import { ndService, ndSource, ndSourceIsLive, type NdSite, type NdVehicle } from "@/modules/nd";

/**
 * GET /api/v1/nd/options — what the phone's ND screens need to start: the plants this user sees, the vehicles that
 * can be tested now (for the entry form), the chat messages of the last 24 hours per plant, and the company's time
 * zone. When DriveSense cannot be reached, `error` says so and the lists are empty.
 */
export const GET = route({ roles: ["ADMIN", "DISPATCHER", "GATE_STAFF"] }, async ({ db, user }) => {
  let sites: NdSite[] = [];
  let vehicles: NdVehicle[] = [];
  let error: string | null = null;
  try {
    sites = await ndService.sites(db, user);
    vehicles = (await ndSource.vehicles(sites.length === 1 ? sites[0].code : undefined)).filter((v) =>
      sites.some((s) => s.code === v.site),
    );
  } catch (err) {
    error = err instanceof Error ? err.message : "The plant and vehicle lists could not be loaded.";
  }
  const [counts, company] = await Promise.all([
    ndService.recentCounts(db, user),
    db.company.findFirst({ select: { timeZone: true } }),
  ]);
  return {
    sites,
    vehicles,
    live: ndSourceIsLive(),
    error,
    counts,
    timeZone: company?.timeZone || "Asia/Karachi",
    isGate: user.role === "GATE_STAFF",
    isAdmin: user.role === "ADMIN",
    /** May delete other people's messages (the Super Admin and the people they allow). */
    canDelete: may(user, "nd:delete"),
  };
});
