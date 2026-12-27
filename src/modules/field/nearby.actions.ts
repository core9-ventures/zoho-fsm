"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/action";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";
import { idParam } from "@/lib/validation";
import { assignNearbySchema, type AssignNearbyInput } from "./field.schema";
import { nearbyService } from "./nearby.service";

const OPS = ["ADMIN", "DISPATCHER"] as const;

/** The vehicles around a technician that need a redo, a service or a removal. */
export async function nearbyVehiclesAction(technicianId: string) {
  return runAction({ roles: OPS, permission: "dispatch:view", input: z.object({ technicianId: idParam }) }, { technicianId }, async ({ db, user, input }) =>
    nearbyService.list(db, user, await getDsUser(), input.technicianId),
  );
}

export async function assignNearbyAction(input: AssignNearbyInput) {
  const res = await runAction({ roles: OPS, permission: "dispatch:edit", input: assignNearbySchema }, input, async ({ db, user, input }) =>
    nearbyService.assign(db, user, await getDsUser(), input),
  );
  if (res.ok) {
    revalidatePath("/dispatch");
    revalidatePath("/work-orders", "layout");
  }
  return res;
}
