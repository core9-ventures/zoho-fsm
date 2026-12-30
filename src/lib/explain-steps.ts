import type { ExplainKind } from "./explain";

/**
 * After what a status means (lib/explain.ts): what can be done about it, and what comes next. Clients read these too, so
 * they never name a button only the office has. A finished status that needs nothing says so, or is left out.
 */
const STEPS: Partial<Record<ExplainKind, Record<string, [todo: string, next: string]>>> = {
  vehicle: {
    Active: ["Nothing is needed. Open the vehicle to see its visits and device.", "It gets one service visit every quarter."],
    "Pending Installation": ["Plan an installation visit, and have the vehicle available.", "Once the device is fitted, the vehicle becomes active."],
    "Not in register": ["Check the number plate and add the vehicle to the list.", "It then counts in the fleet and the reports."],
    Removed: ["Nothing is needed.", "It can be put back if it returns to the fleet."],
  },
  service: {
    g: ["Nothing is needed this quarter.", "The next service is due next quarter."],
    a: ["Plan a visit, and have the vehicle available.", "If no visit is done before the quarter ends, it shows as missed."],
    r: ["Plan this vehicle first.", "It turns green as soon as a service visit is done."],
  },
  device: {
    Available: ["Use it for the next installation.", "It shows as installed once it is on a vehicle."],
    Allocated: ["Fit it on the vehicle it was set aside for.", "It shows as installed after the visit."],
    Installed: ["Nothing is needed while it works.", "If it is taken off, it comes back here for a check."],
    Removed: ["Check if it still works.", "It goes to repair, or back to the store."],
    "Awaiting Repair": ["Send it to the repair team.", "It then shows as under repair."],
    "Under Repair": ["Wait for the repair team.", "It comes back as repaired, or is scrapped."],
    Repaired: ["Put it back in the store or set it aside for a vehicle.", "It can be installed again."],
    Scrap: ["Nothing can be done with it.", "Only its history is kept."],
  },
  record: {
    Draft: ["Open it, fill in the rest and submit it.", "Once submitted, it counts as a visit."],
    Scheduled: ["Have the vehicle ready on the planned day.", "It shows as in progress when the technician starts."],
    "In progress": ["Wait for the technician to finish.", "It shows as submitted when the record is sent."],
    Submitted: ["Nothing is needed.", "The visit counts in the reports."],
  },
  case: {
    Open: ["Plan a visit to repair the damage, and speak to the driver.", "It closes after a finished visit."],
    Closed: ["Nothing is needed.", "A new report opens a new case."],
  },
  ticket: { Open: ["Reply there if the team asks for something.", "The team closes it when the problem is solved."] },
  monitoring: {
    WORKING: ["Nothing is needed.", "It is read again every hour."],
    SILENT: ["Check that the camera is not covered or moved.", "If it stays silent, a technician should test it."],
    OFFLINE: ["Find out if the vehicle is parked or in a workshop.", "After 10 days offline, a technician visit is suggested."],
    NOT_FOUND: ["Compare the vehicle number with the real plate.", "With the right number, its readings appear."],
    WAITING: ["Nothing is needed.", "The first reading comes within a few hours."],
    OUT: ["Nothing is needed.", "Mark it as in use again when it returns to the road."],
    BLOCKED: ["Ask the driver to clear the camera.", "It clears by itself once the view is open."],
  },
  severity: {
    HIGH: ["Watch the video if there is one, and speak to the driver.", "Several of these on one vehicle call for a follow-up."],
    MEDIUM: ["Remind the driver of the rule.", "If it keeps happening, it needs a follow-up."],
    LOW: ["Look at it only if it happens often.", "It stays in the vehicle's history."],
  },
  fixedDevice: {
    OK: ["Nothing is needed.", "It is checked again every hour."],
    REDO: ["Send a technician to repair it.", "If it comes online again, it leaves this list. If not, it is taken out."],
    REMOVAL: ["Send a technician to take it off the vehicle.", "The device goes back to the store and can be used again."],
    NOT_FOUND: ["Correct the vehicle or device number.", "It can then be watched."],
    WAITING: ["Nothing is needed.", "The first check runs within the hour."],
  },
  test: {
    WAITING: ["Wait for the result.", "It shows as passed or failed."],
    NOT_OK: ["Fix what failed and test again.", "If it keeps failing, the Core9 team looks at it."],
    ESCALATED: ["Wait for the Core9 team, and answer their questions.", "They say what to do with the device."],
  },
  job: {
    NEW: ["Choose a technician and a time.", "It then shows as scheduled."],
    SCHEDULED: ["Nothing is needed until the visit.", "The technician starts the job on the day."],
    DISPATCHED: ["Wait for the technician to start.", "It shows as in progress once work begins."],
    IN_PROGRESS: ["Wait for the technician to finish.", "It then goes to the office for a check."],
    ON_HOLD: ["Read the reason on the job and solve it.", "The technician then finishes the work."],
    COMPLETED: ["The office checks the pictures and the work.", "If all is right, the job is closed."],
    CLOSED: ["Nothing is needed.", "It can be invoiced."],
  },
  installation: {
    ON_HOLD: ["Read what is missing. The technician corrects it.", "It then goes back for approval."],
    IN_APPROVAL: ["An admin looks at it and approves it.", "It then shows as completed."],
    COMPLETED: ["Nothing is needed.", "It stays in the vehicle's history."],
  },
  stock: {
    FREE: ["Use it for the next installation.", "It shows as used once it is on a vehicle."],
    FAULTY: ["Send it to repair.", "It can be used again once it is fixed."],
  },
  warranty: {
    active: ["If something breaks, ask for a warranty repair.", "You are warned 30 days before it ends."],
    expiring: ["Check the item now, while repairs are still covered.", "After the end date, repairs may be charged."],
    expired: ["Ask for the price before a repair.", "It keeps its history."],
    none: ["Add the date if you know it.", "The item then shows how long it is covered."],
  },
  estimate: {
    DRAFT: ["Check the prices and send it.", "The customer then accepts or refuses it."],
    SENT: ["Wait for the customer's answer.", "Once accepted, the work can start."],
    APPROVED: ["Make the job.", "The work is planned and later invoiced."],
    REJECTED: ["Ask why, and change it if needed.", "A changed estimate can be sent again."],
  },
  invoice: {
    DRAFT: ["Check it and send it.", "It then waits for payment."],
    SENT: ["Wait for the payment.", "After the due date it shows as overdue."],
    PARTIALLY_PAID: ["The rest still has to be paid.", "It shows as paid when nothing is open."],
    OVERDUE: ["The payment is needed now.", "It shows as paid when the money is recorded."],
  },
};

export const stepsOf = (kind: ExplainKind | undefined, key: string | null | undefined) => (kind && key ? STEPS[kind]?.[key] : undefined);
export const ALL_STEPS = STEPS;
