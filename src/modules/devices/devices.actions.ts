"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { devicesService } from "./devices.service";
import { runAction } from "@/lib/action";
import { idParam } from "@/lib/validation";
import { setDeviceStatusSchema } from "./devices.schema";

/** The office removes a device from the stock. */
export async function deleteDeviceAction(id: string) {
  const res = await runAction(
    { roles: ["ADMIN", "DISPATCHER"], permission: "workOrders:delete", input: z.object({ id: idParam }) },
    { id },
    ({ db, input }) => devicesService.remove(db, input.id),
  );
  if (res.ok) revalidatePath("/devices");
  return res;
}

/** The office marks a device In stock or Faulty. */
export async function setDeviceStatusAction(id: string, status: "FREE" | "FAULTY") {
  const res = await runAction(
    {
      roles: ["ADMIN", "DISPATCHER"],
      permission: "workOrders:edit",
      input: z.object({ id: idParam }).merge(setDeviceStatusSchema),
    },
    { id, status },
    ({ db, input }) => devicesService.setStatus(db, input.id, input.status),
  );
  if (res.ok) revalidatePath("/devices");
  return res;
}
