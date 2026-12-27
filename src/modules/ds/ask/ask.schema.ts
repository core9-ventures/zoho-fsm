import { z } from "zod";

/** What a client's own person can ask for (a part of the request categories). */
export const ASK_FOR = ["REPAIR", "MAINTENANCE", "INSTALLATION", "INSPECTION", "OTHER"] as const;

export const askSchema = z.object({
  vehicle: z.string().min(1, "Choose a vehicle.").max(60),
  category: z.enum(ASK_FOR),
  details: z.string().trim().min(3, "Tell us what is wrong or needed.").max(2000),
  phone: z.string().trim().max(50),
  /** The day that suits them, or "". */
  day: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a day.")]),
});
export type AskInput = z.infer<typeof askSchema>;
