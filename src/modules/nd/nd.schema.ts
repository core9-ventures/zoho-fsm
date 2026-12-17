import { z } from "zod";
import { optionalText } from "@/lib/validation";
import { dateRangeFields } from "@/lib/date-range";
import type { NdCheckKey } from "./nd.source";

/** The vehicle test checks of the testing SOP, in order. */
export const ND_CHECKS: { key: NdCheckKey; label: string }[] = [
  { key: "ACCOUNT", label: "Device on the Nestlé account and on this vehicle" },
  { key: "ONLINE", label: "Vehicle online" },
  { key: "DSM", label: "DSM alert with 4 of 4 attachments" },
  { key: "ADAS", label: "Forward Collision (ADAS) alert" },
  { key: "ANGLE", label: "Cameras point the right way" },
  { key: "TIME", label: "Device time correct" },
  { key: "FLEET", label: "Fleet in Hetu matches the TMS transporter" },
];

export const ND_TEST_STATUSES = ["WAITING", "OK", "NOT_OK", "ESCALATED"] as const;
export type NdTestStatus = (typeof ND_TEST_STATUSES)[number];
export const ND_STATUS_LABEL: Record<NdTestStatus, string> = {
  WAITING: "Waiting",
  OK: "Testing OK",
  NOT_OK: "Not OK",
  ESCALATED: "Escalated",
};

/** After this many failed tries a test is escalated to the Core9 team. */
export const ND_MAX_TRIES = 3;

export type NdCheck = { key: NdCheckKey; label: string; status: "OK" | "FAIL" | "WAIT"; note?: string };

/** The file slots of an entry: the Bilty photo and a second file. */
export const ND_ENTRY_FILES = { BILTY: "Bilty photo", OTHER: "Second file (driver or vehicle photo)" } as const;
export type NdEntrySlot = keyof typeof ND_ENTRY_FILES;

export const ND_ENTITY = { ENTRY: "ND_ENTRY", MESSAGE: "ND_MESSAGE" } as const;

export type NdAuthorKind = "GATE" | "TEAM" | "BOT";

export const createNdEntrySchema = z.object({
  site: z.string().trim().min(1, "Choose the plant.").max(20),
  vehicleNo: z.string().trim().min(1, "Choose the vehicle.").max(30),
  note: optionalText(500).optional(),
});
export type CreateNdEntryInput = z.infer<typeof createNdEntrySchema>;

export const ndMessageSchema = z.object({
  site: z.string().trim().min(1, "Choose the plant.").max(20),
  body: z.string().trim().max(2000, "A message can be at most 2,000 characters.").default(""),
});
export type NdMessageInput = z.infer<typeof ndMessageSchema>;

export const ndEntryListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).catch(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  search: z.string().trim().max(100).optional().catch(undefined),
  site: z.string().trim().max(20).optional().catch(undefined),
  status: z.enum(ND_TEST_STATUSES).optional().catch(undefined),
  ...dateRangeFields,
});
export type NdEntryListQuery = z.infer<typeof ndEntryListQuerySchema>;

export type NdFile = { id: string; fileName: string; contentType: string | null; kind: string; slot: string | null };

export type NdEntryDto = {
  id: string;
  site: string;
  siteName: string;
  vehicleNo: string;
  transporter: string | null;
  deviceId: string | null;
  note: string | null;
  testStatus: NdTestStatus;
  checks: NdCheck[];
  result: string | null;
  attempts: number;
  testedAt: string | null;
  createdAt: string;
  files: NdFile[];
};

export type NdMessageDto = {
  id: string;
  site: string;
  authorKind: NdAuthorKind;
  authorName: string;
  body: string;
  entryId: string | null;
  createdAt: string;
  file: NdFile | null;
  mine: boolean;
};
