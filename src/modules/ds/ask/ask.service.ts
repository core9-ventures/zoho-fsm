import "server-only";
import type { AskInput } from "./ask.schema";
import { dbFor as fsmDbFor } from "@/lib/auth";
import type { CurrentUser } from "@/lib/ds/auth";
import { BadRequestError } from "@/lib/ds/errors";
import { loadFleet } from "@/modules/ds/fleet";
import { CATEGORY_LABEL, requestsService } from "@/modules/requests";

/** The vehicles this person may ask for: their own, whatever fleets are ticked at the top. */
async function vehiclesOf(user: CurrentUser) {
  const fleet = await loadFleet({ ...user, viewFleets: [] });
  return fleet.fVehicles.map((v) => ({ id: v.id, plate: v.plate })).sort((a, b) => a.plate.localeCompare(b.plate));
}

export const askService = {
  vehicles: vehiclesOf,

  /** The newest requests this person sent, with where each one stands. */
  async mine(user: CurrentUser) {
    const rows = await fsmDbFor(user.fsm).serviceRequest.findMany({
      where: { customerId: user.client.id, createdById: user.id },
      select: {
        id: true,
        number: true,
        title: true,
        status: true,
        createdAt: true,
        workOrders: { where: { deletedAt: null }, take: 1, orderBy: { createdAt: "desc" }, select: { status: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map(({ workOrders, ...r }) => ({ ...r, job: workOrders[0]?.status ?? null }));
  },

  /** Puts the request in Core9's own queue (Service requests). The client is always the person's own, never one they send. */
  async send(user: CurrentUser, input: AskInput) {
    const vehicle = (await vehiclesOf(user)).find((v) => v.id === input.vehicle);
    if (!vehicle) throw new BadRequestError("Choose one of your vehicles.", { vehicle: ["Choose one of your vehicles."] });
    const r = await requestsService.create(fsmDbFor(user.fsm), user.fsm, {
      customerId: user.client.id,
      addressId: "",
      assetId: "",
      title: `${CATEGORY_LABEL[input.category]}: ${vehicle.plate}`,
      description: input.details,
      priority: "MEDIUM",
      source: "WEB",
      category: input.category,
      zohoTicket: "",
      contactName: user.fullName,
      contactPhone: input.phone,
      contactEmail: user.email,
      preferredAt: input.day ? `${input.day}T09:00` : "",
    });
    return { number: r.number };
  },
};
