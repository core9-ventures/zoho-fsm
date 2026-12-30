import "server-only";
import { count, type BotTask } from "./bots.types";
import { daysSince, each, makeJob, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { BadRequestError } from "@/lib/errors";
import { ND_CLIENT } from "@/lib/menu";
import { formatIn } from "@/lib/tz";
// eslint-disable-next-line no-restricted-imports -- not in the index: only the office screens load it.
import { plannedWork } from "@/modules/field/nearby.service";
import { ndFixedService, ndIdleService } from "@/modules/nd";

const TZ = "Asia/Karachi";
/** A device marked as fixed gets this long to come back online. */
const BACK_DAYS = 2;

async function state(c: BotContext) {
  const client = await c.db.customer.findFirst({ where: { legacyId: ND_CLIENT }, select: { id: true } });
  const { devices, tasks, rule } = await ndFixedService.overview(c.db);
  const isPlanned = client ? await plannedWork(c.db, c.user, [client.id]) : () => false;
  const free = tasks.filter((t) => t.device.vehicleNo && !(client && isPlanned(client.id, t.device.vehicleNo)));
  const fresh = free.filter((t) => t.status === "OPEN");
  return {
    client,
    rule,
    devices,
    tasks,
    redo: fresh.filter((t) => t.kind === "REDO"),
    removal: fresh.filter((t) => t.kind === "REMOVAL"),
    // The visit is over (its job is closed, or it was marked as fixed), and the device is still away.
    again: free.filter((t) => t.status !== "OPEN" && daysSince(t.updatedAt) >= BACK_DAYS),
  };
}
type Task = Awaited<ReturnType<typeof state>>["tasks"][number];

/** Permanent ND devices: the hourly check finds the ones that are away, this makes the job for each. */
export const ndBot: BotDef = {
  see: (c) => may(c, "nd:view"),
  async read(c) {
    const s = await state(c);
    const idle = await ndIdleService.overview(c.db);
    if (!s.devices.length && !s.tasks.length && !idle.waiting.length) return { line: "No permanent device is listed yet. Add them under Permanent devices, and the bot watches them every hour.", tasks: [], waiting: true };
    const acts = s.client && may(c, "nd:edit") && may(c, "workOrders:create") ? [{ key: "job", one: "Make job", all: "Approve all" }] : undefined;
    const row = (t: Task) => ({
      id: t.id,
      cells: [
        t.device.vehicleNo,
        t.device.deviceId ? `Device ${t.device.deviceId}` : "Device number not known",
        t.device.site ?? t.device.transporter ?? "",
        t.device.lastSeenAt ? `Last online ${formatIn(t.device.lastSeenAt, TZ, "d MMM yyyy")}` : "Never online",
      ],
    });
    const tasks: BotTask[] = [];
    const add = (key: string, list: Task[], title: string, hint: string) => {
      if (list.length) tasks.push({ key, title, hint, acts, rows: list.map(row) });
    };
    add("redo", s.redo, `Send a technician to redo ${count(s.redo.length, "device")}`, `Offline for more than ${s.rule.redoDays} days.`);
    add("removal", s.removal, `Take out ${count(s.removal.length, "device")}`, `Offline or without a trip for more than ${s.rule.removalDays} days, or sent here by a person.`);
    if (idle.waiting.length)
      tasks.push({
        key: "idle",
        title: `Decide about ${count(idle.waiting.length, "device")} without trips`,
        hint: `Installed more than ${idle.rule.installedDays} days ago, and no trip for more than ${idle.rule.redoDays} days.`,
        rows: idle.waiting.slice(0, 50).map((d) => ({ id: d.id, cells: [d.vehicleNo, `Device ${d.deviceId}`, d.fleet ?? "", `No trip for ${d.atLeast ? "more than " : ""}${d.idle} days`] })),
        link: { label: "Open the list", href: "/nd/redo?tab=idle" },
      });
    add("again", s.again, `Send somebody again to ${count(s.again.length, "vehicle")}`, "The visit is over, but the device is still offline.");
    const odd = s.devices.filter((d) => d.stage === "NOT_FOUND");
    if (odd.length)
      tasks.push({
        key: "odd",
        title: `Check the number of ${count(odd.length, "device")}`,
        hint: "DriveSense does not know this vehicle or device, so the bot cannot watch it.",
        rows: odd.map((d) => ({ id: d.id, cells: [d.vehicleNo || "No vehicle", d.deviceId ? `Device ${d.deviceId}` : "No device number", d.checkError ?? ""] })),
        link: { label: "Open the list", href: "/nd/redo?tab=devices" },
      });
    const ok = s.devices.filter((d) => d.stage === "OK").length;
    return { line: `${ok.toLocaleString("en-US")} of ${count(s.devices.length, "permanent device")} working, ${count(s.tasks.length, "open task")}.`, tasks };
  },
  async run(c, task, act, ids) {
    if (!["redo", "removal", "again"].includes(task) || act !== "job" || !may(c, "nd:edit") || !may(c, "workOrders:create")) throw unknownButton();
    const s = await state(c);
    if (!s.client) throw new BadRequestError("Nestlé is not in the customer list.");
    const customerId = s.client.id;
    const chosen = new Set(ids);
    return each(
      s.tasks.filter((t) => chosen.has(t.id)),
      (t) => t.device.vehicleNo,
      (n) => `${count(n, "job")} made, waiting on the Dispatch board`,
      (t) =>
        c.db.$withTx(async () => {
          const out = t.kind === "REMOVAL";
          const job = await makeJob(c, {
            customerId,
            plate: t.device.vehicleNo,
            what: out ? "Removal" : "Redo",
            priority: "HIGH",
            lines: [
              out ? "Take the device out and bring it back to the store." : "Permanent device offline. Repair it and bring it back online.",
              t.device.deviceId && `Device: ${t.device.deviceId}`,
              t.device.site && `Plant: ${t.device.site}`,
              t.device.transporter && `Transporter: ${t.device.transporter}`,
              task === "again" && "A visit was made before, and the device is still offline.",
            ],
          });
          await ndFixedService.taskAction(c.db, c.user, { id: t.id, action: "start", note: `Job ${job.number}` });
        }),
    );
  },
};
