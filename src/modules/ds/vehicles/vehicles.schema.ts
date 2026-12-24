import { z } from "zod";
import { regionFromCity } from "@/modules/ds/fleet/derive";

const opt = z.string().trim().max(200).optional().or(z.literal(""));

/** Add or edit a vehicle (legacy forms.js:241-261). */
export const vehicleSchema = z
  .object({
    plate: z.string().trim().min(3, "Enter the plate number").max(20),
    fleet: opt,
    transporter: opt,
    region: opt,
    city: opt,
    vehicleType: opt,
    make: opt,
    model: opt,
    year: opt,
    remarks: z.string().trim().max(2000).optional().or(z.literal("")),
    reason: z.string().trim().max(500).optional().or(z.literal("")),
  })
  // Every vehicle belongs to a region (issue 14): pick one, or a city that says which.
  .refine((v) => !!v.region || !!regionFromCity(v.city), {
    path: ["region"],
    message: "Choose the region (or a city, which sets it)",
  });
export type VehicleInput = z.infer<typeof vehicleSchema>;

export const CITIES = [
  "Karachi",
  "Hyderabad",
  "Lahore",
  "Sheikhupura",
  "Faisalabad",
  "Multan",
  "Rahim Yar Khan",
  "Islamabad",
  "Tarnol",
];
