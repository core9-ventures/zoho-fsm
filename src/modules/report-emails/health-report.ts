import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook } from "@/lib/excel";
import type { Mail } from "@/lib/mail";
import { formatIn } from "@/lib/tz";
import { isOtherCustomer } from "@/modules/ds/fleet/access";
import { inHealthTab, OFFLINE_AGES, offlineAge, TOWER_HOURS, type HealthState } from "@/modules/tower/tower.rules";
// Not the module index: it also holds the page scope, which cannot run in the worker.
// eslint-disable-next-line no-restricted-imports
import { towerService, type TowerVehicleRow } from "@/modules/tower/tower.service";

const LONGEST = 15;
const STATE_NAME: Record<HealthState, string> = {
  WORKING: "Working",
  SILENT: "Not alerting",
  OFFLINE: "Offline",
  NOT_FOUND: "Not in DriveSense",
  WAITING: "Not read yet",
  OUT: "Out of use",
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x: number) => x.toLocaleString("en-US");
const cell = "padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:left";
const table = (head: string[], rows: (string | number)[][]) =>
  `<table style="border-collapse:collapse;width:100%;font-size:14px"><tr>${head.map((h) => `<th style="${cell};color:#6b7280;font-weight:600">${esc(h)}</th>`).join("")}</tr>${rows
    .map((r) => `<tr>${r.map((c) => `<td style="${cell}">${esc(typeof c === "number" ? n(c) : c)}</td>`).join("")}</tr>`)
    .join("")}</table>`;

/** The vehicle health of one client as an email: the same numbers as the Vehicle health page. */
export async function healthReport(
  db: AppDb,
  companyId: string,
  customer: { id: string; name: string; legacyId: string | null },
  timeZone: string,
  withFile: boolean,
): Promise<Omit<Mail, "to">> {
  const rows = await towerService.health(db, { companyId } as CurrentUser, {
    customerId: customer.id,
    keep: (v) => !isOtherCustomer(customer.legacyId ?? "", v.transporter),
  });
  const newest = rows.reduce<Date | null>((a, r) => (r.tower?.checkedAt && (!a || r.tower.checkedAt > a) ? r.tower.checkedAt : a), null);
  if (!newest) throw new BadRequestError(`No vehicle of ${customer.name} has been read yet, so there is nothing to report.`);

  const at = (d: Date | null | undefined) => (d ? formatIn(d, timeZone) : "");
  const count = (s: HealthState) => rows.filter((r) => r.state === s).length;
  const online = count("WORKING") + count("SILENT");
  const known = online + count("OFFLINE");
  const offline = rows.filter((r) => r.state === "OFFLINE");
  const since = (r: TowerVehicleRow) => r.tower?.lastSeenAt?.getTime() ?? 0;
  const longest = [...offline].sort((a, b) => since(a) - since(b)).slice(0, LONGEST);
  const late = Date.now() - newest.getTime() > 3 * 3_600_000;

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111827;max-width:680px">
<h2 style="margin:0 0 4px">Vehicle health: ${esc(customer.name)}</h2>
<p style="margin:0 0 16px;color:#6b7280">Read ${esc(at(newest))}. Offline and not alerting mean more than ${TOWER_HOURS} hours.</p>
${late ? `<p style="padding:8px 12px;background:#fef3c7">Newer data is missing: these numbers are from the last reading above.</p>` : ""}
<p style="font-size:18px"><b>${known ? `${Math.round((online / known) * 100)}% online` : "Online status not known"}</b> ${n(online)} of ${n(known)} vehicles</p>
${table(
  ["State", "Vehicles"],
  [
    ["Working", count("WORKING")],
    ["Not alerting", count("SILENT")],
    ["Offline", offline.length],
    ["Camera blocked", rows.filter((r) => inHealthTab(r, "camera")).length],
    ["Camera misaligned or dirty", rows.filter((r) => inHealthTab(r, "view")).length],
    ["Device fault", rows.filter((r) => inHealthTab(r, "fault")).length],
    ["Not in DriveSense", count("NOT_FOUND")],
    ["Not read yet", count("WAITING")],
    ["Out of use", count("OUT")],
  ],
)}
${
  offline.length
    ? `<h3 style="margin:20px 0 4px">How long they have been offline</h3>${table(
        ["Offline for", "Vehicles", "What to do"],
        OFFLINE_AGES.map((a) => [a.label, offline.filter((r) => offlineAge(r.tower) === a.key).length, a.todo]),
      )}
<h3 style="margin:20px 0 4px">Offline the longest</h3>${table(
        ["Vehicle", "Fleet", "Transporter", "Last online"],
        longest.map((r) => [r.plate, r.fleet ?? "", r.transporter ?? "", at(r.tower?.lastSeenAt) || "Never online"]),
      )}`
    : ""
}
<p style="margin-top:20px;color:#6b7280;font-size:12px">Sent automatically by Core9. To stop it, ask your contact at Core9.</p>
</div>`;

  const file = withFile
    ? {
        name: `vehicle-health-${formatIn(new Date(), timeZone, "yyyy-MM-dd")}.xlsx`,
        content: Buffer.from(
          await buildWorkbook({
            name: "Vehicle health",
            headers: ["Vehicle", "State", "Fleet", "Transporter", "Device", "Last online", "Last alert", "Camera blocked (48 hours)", "Device faults (48 hours)"],
            textColumns: [1, 5],
            rows: rows.map((v) => [
              v.plate,
              STATE_NAME[v.state],
              v.fleet,
              v.transporter,
              v.tower?.deviceId ?? "",
              at(v.tower?.lastSeenAt),
              at(v.tower?.lastAlertAt),
              v.blocked,
              v.faults.map((f) => `${f.label} (${f.count})`).join(", "),
            ]),
          }),
        ),
      }
    : undefined;
  return { subject: `Vehicle health: ${customer.name}, ${formatIn(new Date(), timeZone, "dd MMM yyyy")}`, html, file };
}
