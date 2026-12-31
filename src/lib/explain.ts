import { stepsOf } from "./explain-steps";

/**
 * What each status label means, in words a client understands. Shown by <ExplainLayer> when someone points at, taps or
 * tabs to the label. The same word can mean different things ("Active" vehicle, "Active" client), so it is kept per kind.
 * Keep the text true to the rules: vehicle and service follow modules/ds/fleet/derive.ts, monitoring follows
 * modules/tower/tower.rules.ts.
 */
export const EXPLAIN = {
  vehicle: {
    Active: "A device is installed on this vehicle, and it is part of the service plan.",
    "Pending Installation": "This vehicle is waiting for a device. Services start once one is installed.",
    "Not in register": "Visits were recorded for this vehicle, but it is not in the device list. The list needs a check.",
    Removed: "This vehicle is no longer in the fleet. Its old records are kept.",
  },
  service: {
    g: "The service visit for this quarter is done.",
    a: "The service visit for this quarter is not done yet. It is due before the quarter ends.",
    r: "There was no service visit last quarter, and none yet this quarter. This vehicle should be serviced first.",
  },
  device: {
    Available: "In the store and ready to be installed.",
    Allocated: "Set aside for a vehicle, not installed yet.",
    Installed: "Fitted on a vehicle now.",
    Removed: "Taken off a vehicle. It waits for a check before it is used again.",
    "Awaiting Repair": "Has a problem and waits for the repair team.",
    "Under Repair": "The repair team is working on it.",
    Repaired: "Fixed, and can go back to the store.",
    Scrap: "Cannot be repaired and will not be used again.",
  },
  record: {
    Draft: "Started but not sent. It does not count as a visit yet.",
    Scheduled: "The visit is planned but has not started.",
    "In progress": "A technician is working on this visit.",
    Submitted: "The technician finished the visit and sent the record.",
  },
  visit: {
    "New Installation": "A device was fitted on this vehicle for the first time.",
    Reinstallation: "A device was fitted again on a vehicle that had one before.",
    "Device Replacement": "The old device was swapped for another one.",
    "Device Removal": "The device was taken off the vehicle.",
    Service: "The regular visit each vehicle gets once every quarter.",
    "Redo Service": "Another visit in a quarter where the regular service was already done.",
  },
  case: {
    Open: "Tampering was reported, and no finished visit has closed it yet.",
    Closed: "A technician visited the vehicle after the report and finished the visit.",
  },
  ticket: {
    Open: "The support team is still working on this ticket.",
    Closed: "The support team has finished this ticket.",
  },
  client: {
    Active: "This client is in use, and its data is shown.",
    Archived: "Nobody can open this client. Its records are kept.",
    Deleted: "This client is taken out of the app. A Super Admin can restore it with all its records.",
  },
  monitoring: {
    WORKING: "The device was online and sent alerts in the last 48 hours.",
    SILENT: "The device is online but sent no alert in the last 48 hours. The camera may need a check.",
    OFFLINE: "The device has not been online for more than 48 hours. The vehicle may be parked, or the device needs a check.",
    NOT_FOUND: "DriveSense does not know this vehicle number.",
    WAITING: "The first reading for this vehicle has not come in yet.",
    OUT: "Marked as not in use, so it is left out of the health counters.",
    BLOCKED: "The camera reported that its view was covered or blocked.",
  },
  shift: {
    OVER: "The same driver drove more than 4 hours without a change.",
    CHECK: "The vehicle drove more than 4 hours, and no change of driver was seen. Look at the pictures.",
    SOON: "The vehicle is driving and has nearly reached 4 hours. The driver should change soon.",
    OK: "Nobody drove more than 4 hours without a change.",
    NONE: "The vehicle did not drive in this period.",
  },
  severity: {
    HIGH: "The most serious kind of alert, such as a drowsy driver or phone use.",
    MEDIUM: "Unsafe driving that needs attention, such as no seat belt.",
    LOW: "A smaller warning, such as leaving the lane.",
  },
  fixedDevice: {
    OK: "The device is online as it should be.",
    REDO: "The device has been offline too long. A technician should visit and fix it.",
    REMOVAL: "The device has been offline so long that it should be taken off the vehicle.",
    NOT_FOUND: "DriveSense does not show this device or vehicle.",
    WAITING: "The first check has not run yet.",
  },
  test: {
    WAITING: "The device test has not finished yet.",
    OK: "The device passed every check.",
    NOT_OK: "At least one check failed. The technician can fix it and test again.",
    ESCALATED: "The test failed several times, so the Core9 team is looking at it.",
  },
  job: {
    NEW: "The job is created but has no visit time yet.",
    SCHEDULED: "A technician and a time are set.",
    DISPATCHED: "The job was sent to the technician.",
    IN_PROGRESS: "The technician is working on it.",
    ON_HOLD: "The work is paused. The reason is on the job.",
    COMPLETED: "The technician finished. The office still has to check the work.",
    CLOSED: "The office checked the work, and the job is finished.",
    CANCELLED: "This job will not be done.",
  },
  installation: {
    ON_HOLD: "Something is missing or wrong. The technician has to correct it.",
    IN_APPROVAL: "The technician corrected it. An admin has to approve it.",
    COMPLETED: "The work is done, and the record is finished.",
  },
  stock: {
    FREE: "Not on any vehicle and ready to use.",
    USED: "Fitted on a vehicle now.",
    FAULTY: "Not working, so it must not be installed.",
  },
  asset: {
    ACTIVE: "In use now.",
    IN_REPAIR: "Being repaired, so it is not in use.",
    RETIRED: "No longer used. Its history is kept.",
  },
  warranty: {
    active: "Repairs under the warranty terms are still covered.",
    expiring: "The warranty ends within the next 30 days.",
    expired: "The warranty has ended, so repairs may be charged.",
    none: "No warranty date is saved for this item.",
  },
  estimate: {
    DRAFT: "Being prepared and not sent yet.",
    SENT: "Sent to the customer, who has not answered yet.",
    APPROVED: "The customer accepted this price.",
    REJECTED: "The customer did not accept this price.",
  },
  invoice: {
    DRAFT: "Being prepared and not sent yet.",
    SENT: "Issued to the customer and waiting for payment.",
    PARTIALLY_PAID: "Part of the amount is paid, and the rest is still open.",
    PAID: "Paid in full.",
    OVERDUE: "The payment date has passed, and it is not fully paid.",
    VOID: "Cancelled. Nothing has to be paid.",
  },
} as const;

export type ExplainKind = keyof typeof EXPLAIN;

/** The meaning of a label, or undefined when there is nothing to add. */
export const meaningOf = (kind: ExplainKind | undefined, key: string | null | undefined): string | undefined =>
  kind && key ? (EXPLAIN[kind] as Record<string, string>)[key] : undefined;

/** Props for a label that explains itself: `<Badge {...explain("job", status)}>`. `more` adds this item's own facts. */
export function explain(kind: ExplainKind | undefined, key: string | null | undefined, more?: string): Record<string, string> {
  return explained([meaningOf(kind, key), more].filter(Boolean).join(" "), stepsOf(kind, key));
}

/** The same props for a text of your own. `title` is for something whose own words are too long, such as a table row. */
export function explained(text: string, steps?: readonly [todo: string, next: string], title?: string): Record<string, string> {
  if (!text) return {};
  return {
    "data-explain": text,
    ...(steps && { "data-explain-do": steps[0], "data-explain-next": steps[1] }),
    ...(title && { "data-explain-title": title }),
    "aria-description": [text, ...(steps ?? [])].join(" "),
  };
}
