"use server";

import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { canWriteRecords } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { waParse } from "./paste";

/** Reads a pasted field message into jobs (vehicles in the person's scope only). */
export async function parseMessageAction(raw: string) {
  return runAction({ access: canWriteRecords, input: z.string().max(100_000) }, raw, async ({ user, input }) => {
    const fleet = await loadFleet(user);
    const vehicles = fleet.fVehicles.map((v) => ({ id: v.id, plate: v.plate, city: v.city }));
    return waParse(input, vehicles, fleet.today).map((j) => ({
      vid: j.vid,
      plate: j.plate,
      known: !!j.vid,
      type: j.type,
      date: j.date,
      time: j.time,
      who: j.who,
      serials: j.serials,
      sim: j.sim,
      location: j.location,
      tamper: j.tamper,
      other: j.other,
      photos: j.photos,
      videos: j.videos,
      text: j.text,
    }));
  });
}
