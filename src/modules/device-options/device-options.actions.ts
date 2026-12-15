"use server";

import { revalidatePath } from "next/cache";
import { deviceOptionsService } from "./device-options.service";
import { createDeviceOptionSchema, updateDeviceOptionSchema } from "./device-options.schema";
import { runAction } from "@/lib/action";

/** The office adds an entry to the Device model or Device type list. */
export async function createDeviceOptionAction(input: unknown) {
  const res = await runAction(
    { roles: ["ADMIN", "DISPATCHER"], permission: "workOrders:create", input: createDeviceOptionSchema },
    input,
    ({ db, user, input }) => deviceOptionsService.create(db, user, input),
  );
  if (res.ok) revalidatePath("/devices");
  return res;
}

/** The office renames an entry or turns it off or on. */
export async function updateDeviceOptionAction(input: unknown) {
  const res = await runAction(
    { roles: ["ADMIN", "DISPATCHER"], permission: "workOrders:edit", input: updateDeviceOptionSchema },
    input,
    ({ db, input }) => deviceOptionsService.update(db, input),
  );
  if (res.ok) revalidatePath("/devices");
  return res;
}
