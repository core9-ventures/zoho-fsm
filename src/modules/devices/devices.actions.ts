"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { devicesService } from "./devices.service";
import { runAction } from "@/lib/action";
import { idParam } from "@/lib/validation";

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
