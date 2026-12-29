import { z } from "zod";
import { vehicleKey } from "./nd.source";

/**
 * Permanent ND devices: when the bot sends one to redo or to removal. Plain rules with no database or network, so they
 * can be tested on their own. "More than 10 days" means day 11 and later.
 */

export type NdFixedStage = "OK" | "REDO" | "REMOVAL" | "NOT_FOUND" | "WAITING";
export type NdTaskKind = "REDO" | "REMOVAL";
export type NdTaskStatus = "OPEN" | "STARTED" | "FIXED" | "CLOSED";

/** What a source answered about one vehicle. `failed` is no answer: it must never count as offline. */
export type NdDeviceReading =
  | { state: "seen"; at: Date; deviceId?: string | null }
  | { state: "never"; deviceId?: string | null }
  | { state: "not-found" }
  | { state: "failed" };

export type NdFixedLimits = { redoDays: number; removalDays: number };
export const ND_FIXED_DEFAULTS: NdFixedLimits = { redoDays: 10, removalDays: 30 };

const DAY = 86_400_000;

/** Whole days since the device was last online; one that never was counts from its installation (or from being listed). */
export function offlineDays(d: { lastSeenAt: Date | null; installedOn: Date | null; createdAt: Date }, now = new Date()) {
  const from = d.lastSeenAt ?? d.installedOn ?? d.createdAt;
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY));
}

/** The stage for this many days offline. */
export const stageFor = (days: number, limits: NdFixedLimits): "OK" | "REDO" | "REMOVAL" =>
  days > limits.removalDays ? "REMOVAL" : days > limits.redoDays ? "REDO" : "OK";

/** What to do with the open task of a device that is now in `stage`. */
export function taskStep(open: { kind: string } | null, stage: "OK" | "REDO" | "REMOVAL"): {
  close?: "BACK_ONLINE" | "TO_REMOVAL";
  create?: NdTaskKind;
} {
  if (stage === "OK") return open ? { close: "BACK_ONLINE" } : {};
  if (!open) return { create: stage };
  // A removal is not turned back into a redo; only being online again ends it.
  if (stage === "REMOVAL" && open.kind === "REDO") return { close: "TO_REMOVAL", create: "REMOVAL" };
  return {};
}

export type NdFixedInput = { vehicleNo: string; deviceId: string; site?: string; transporter?: string; installedOn?: string };

export const fixedKey = (d: { vehicleNo: string; deviceId: string }) =>
  vehicleKey(d.vehicleNo) || (vehicleKey(d.deviceId) ? `D:${vehicleKey(d.deviceId)}` : "");

/** "2026-12-25" when it is a real day (also 25/12/2026), otherwise "". */
export function dayOrEmpty(raw: string): string {
  const s = raw.trim();
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const day = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : "";
}

/**
 * Pasted lines: "vehicle, device number, installation date", split by commas or tabs. A line with only a device number
 * starts with a comma. Lines without either are given back as `skipped`.
 */
export function parseFixedLines(text: string): { rows: NdFixedInput[]; skipped: string[] } {
  const rows: NdFixedInput[] = [];
  const skipped: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [vehicleNo = "", deviceId = "", date = ""] = line.split(/[,;\t]/).map((x) => x.trim());
    const row = { vehicleNo: vehicleNo.toUpperCase(), deviceId, installedOn: dayOrEmpty(date) };
    const tooLong = vehicleNo.length > 40 || deviceId.length > 60;
    if (!fixedKey(row) || tooLong || (date && !row.installedOn)) skipped.push(line.trim().slice(0, 80));
    else rows.push(row);
  }
  return { rows, skipped };
}

export const ndFixedPasteSchema = z.object({
  text: z.string().trim().min(1, "Enter at least one vehicle or device.").max(100_000, "Use the Excel upload for a list this long."),
});

export const ndFixedRuleSchema = z
  .object({
    redoDays: z.coerce.number().int().min(1).max(365),
    removalDays: z.coerce.number().int().min(2).max(730),
    redoUserIds: z.array(z.string().max(40)).max(50).default([]),
    removalUserIds: z.array(z.string().max(40)).max(50).default([]),
    installedDays: z.coerce.number().int().min(1).max(730).optional(),
  })
  .refine((r) => r.removalDays > r.redoDays, {
    path: ["removalDays"],
    message: "Removal must come after redo: use more days than for redo.",
  });
export type NdFixedRuleInput = z.infer<typeof ndFixedRuleSchema>;

export const ndTaskActionSchema = z.object({
  id: z.string().min(1).max(40),
  action: z.enum(["start", "fixed", "removed"]),
  note: z.string().trim().max(500).default(""),
});
export type NdTaskAction = z.infer<typeof ndTaskActionSchema>;
