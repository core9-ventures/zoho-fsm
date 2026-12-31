/**
 * Help: what each screen is for (SCREENS), and tasks the app walks a person through step by step (TASKS).
 * A step points at something on the screen and never saves, sends or deletes anything: `press` is only for links and tabs.
 */
import type { AppPermission } from "./permissions";

/** What a person must be allowed to do (lib/guide-rights.ts). `top`: a super admin. `visits`: may log visits. */
export type Right = AppPermission | "top" | "visits";

export type Find = {
  /** The words on a button, link, tab or field name. */
  text?: string;
  css?: string;
};

export type Step = {
  title: string;
  text: string;
  /** The screen this step is on. "Next" goes there. Without it the step stays on the screen the last one opened. */
  at?: string;
  /** For a screen with a changing address, such as one vehicle. */
  on?: RegExp;
  find?: Find;
  /** "Next" also opens what is highlighted (a link or a tab). */
  press?: boolean;
  /** Left out when it is not there, for example when this person may not log visits. */
  optional?: boolean;
  /** Left out for people without this right. */
  needs?: Right;
};

/** `needs`: without this right the whole task is left out, because the person could not do it. */
export type Task = { key: string; title: string; hint: string; needs?: Right; steps: Step[] };

/** What a screen is for, by address. The longest matching address wins. */
export const SCREENS: Record<string, string> = {
  "/home": "Everything that waits for you, from all parts of the app. Start your day here.",
  "/dashboard": "Jobs, visits and money at a glance.",
  "/ds/dashboard": "How the fleet is doing: serviced, due and missed vehicles, and what needs attention.",
  "/ds/clients": "All clients. Open one to work in it, in a tab of its own.",
  "/tower/health": "Shows if each vehicle's device is online, sends alerts and has a clear camera view.",
  "/tower/live": "Watch the cameras of one vehicle live. It uses the vehicle's SIM data, so it stops after a few minutes.",
  "/tower/safety": "Driving alerts, such as a drowsy driver or phone use. Check them and follow up on real ones.",
  "/tower/shifts": "Primary vehicles: how long each one drove, and if another driver took over within 4 hours.",
  "/tower/trends": "Driving alerts over months: which vehicles, transporters and alert types get better or worse.",
  "/nd/home": "What waits in ND today: trips, inspections, device recovery and the chat.",
  "/nd/tamper": "Nestlé vehicles on a trip, and signs that someone disturbed the device.",
  "/nd/entries": "Vehicles sent for a device check before their trip, with the result.",
  "/nd/redo": "Devices that went offline or make no trips. They need a repair visit, or have to be taken off.",
  "/nd/chat": "Send a vehicle number here and the bot answers with its check. The team can also talk here.",
  "/nd/sites": "Pick the plants to follow. Vehicles from other plants are left out.",
  "/nd/settings": "What the bot checks before a trip, and what it tells the technician.",
  "/work-orders": "All jobs for technicians, from new to closed.",
  "/requests": "What customers asked for. A request can become a job.",
  "/dispatch": "The calendar of all technicians. Give each job a person and a time.",
  "/maintenance": "Work that repeats. The app creates the jobs when they are due.",
  "/live-map": "Where technicians are now.",
  "/live-map/jobs": "Where technicians were when they started and ended each job.",
  "/attendance": "Who is at work today, where, and with which picture.",
  "/attendance/places": "The places where technicians may start work, and who belongs to each.",
  "/attendance/team": "Switch the location check off for a technician who works somewhere else.",
  "/installations": "Every device put in or taken out, with its pictures.",
  "/installations/drivesense": "The same records, grouped by client.",
  "/installations/photo-changes": "New pictures from technicians for finished records. An admin compares and decides.",
  "/ds/installation": "Installations, swaps and removals for this client, and vehicles still waiting for a device.",
  "/ds/pictures": "Pictures from all visits. Find them by vehicle.",
  "/ds/field": "Your work: vehicles to service and visits you still have to finish.",
  "/ds/visit/plan": "Log what a vehicle needs, then give the visit to a technician. The bot suggests who and when.",
  "/ds/visit": "Record a visit: pick the vehicle, then what you did.",
  "/ds/records": "One visit with its checks, pictures and signatures.",
  "/ds/records/paste": "Turn messages from the field into visits.",
  "/ds/records/verify": "Visits read from messages. Check each one before it counts.",
  "/ds/ask": "Ask Core9 for a visit and see what happened to your earlier requests.",
  "/ds/service": "The quarterly service of every vehicle: done, due and missed. Tampering cases are here too.",
  "/ds/devices": "Every device: where it is, who owns it and what happened to it.",
  "/ds/inventory": "Devices in store, on vehicles and in repair. The bot points out what needs action.",
  "/devices": "Devices technicians can pick when they install.",
  "/ds/fleet": "All vehicles of this client. Open one to see its whole life.",
  "/ds/fleet/move": "Move vehicles to another client or fleet.",
  "/assets": "Equipment that belongs to customers.",
  "/customers": "Customers with their addresses, contacts and work.",
  "/ds/invoicing": "What to bill this quarter: one service per vehicle, with its signed delivery paper.",
  "/estimates": "Price offers to customers.",
  "/invoices": "Invoices, payments and what is still open.",
  "/catalog": "The services and parts you sell, with prices.",
  "/ds/reports": "Reports about the fleet, ready to download.",
  "/reports": "Reports about jobs, technicians and money.",
  "/ds/activity": "Who changed what, and when.",
  "/users": "People who can log in, and what they may do.",
  "/roles": "Sets of rights you can give to people.",
  "/ds/users": "People who can see this client, and what they see.",
  "/ds/admin": "Data loads, connections to other systems and the layout for this client.",
  "/settings": "Your company's name, time zone, tax and currency.",
  "/settings/connections": "The other systems this app reads from. Enter a login here, test it, and see if it works.",
  "/settings/live": "What the app does by itself. Pause a function to save data, and play it again when you need it.",
  "/settings/emails": "Send a client's vehicle health report by email, on the days and to the people you choose.",
  "/checklists": "Lists of steps technicians tick off on a job.",
  "/companies": "Companies that use this app.",
  "/mobile-app": "The phone app version technicians get.",
  "/account": "Your own login and password.",
  "/my-jobs": "Jobs given to you. Open one to start it.",
  "/my-attendance": "Start and end your work with a picture. You must be at your place or job.",
  "/new-installation": "Record a device you put in or took out.",
  "/my-installations": "Records you sent. You can ask to change a wrong picture here.",
};

const heading: Find = { css: "main h1" };

/** Shown to a person only when they may open the first screen; steps on screens they may not open are left out. */
export const TASKS: Task[] = [
  {
    key: "service-life",
    title: "Follow a vehicle through its service life",
    hint: "From the device going in to the visit being billed",
    steps: [
      { at: "/ds/fleet", find: heading, title: "Every vehicle is here", text: "A new vehicle waits for a device. Once a device is installed it becomes active, and its service plan starts." },
      { at: "/ds/fleet", find: { css: 'main table tbody a[href^="/ds/fleet/"]' }, press: true, title: "Open a vehicle", text: "Press the number of any vehicle, or press Next and I will open this one." },
      { on: /^\/ds\/fleet\/[^/]+$/, find: { css: "main h1 + div" }, title: "How is it doing?", text: "Active means a device is fitted. The second label tells you about this quarter's service: done, due or missed. Point at a label to read more." },
      { on: /^\/ds\/fleet\/[^/]+$/, find: { text: "Service cycle" }, press: true, title: "Open the service cycle", text: "This tab shows the plan and all service visits of the vehicle." },
      { on: /^\/ds\/fleet\/[^/]+$/, find: { text: "Service due by" }, title: "One service every quarter", text: "This is the last day for the next visit. If a quarter ends without a visit, the vehicle is marked as missed." },
      { on: /^\/ds\/fleet\/[^/]+$/, find: { text: "Log service" }, optional: true, title: "Record the visit", text: "After the visit, open this form, add the checks and pictures, and submit it. The vehicle then turns to Serviced." },
      { on: /^\/ds\/fleet\/[^/]+$/, find: { text: "Overall life" }, press: true, title: "The whole story", text: "Installations, services, device swaps and tampering of this vehicle, in order." },
      { at: "/ds/service", find: heading, title: "All vehicles together", text: "Here you see which vehicles are done, due and missed this quarter. Start with the missed ones." },
      { at: "/ds/invoicing", find: heading, title: "Billing", text: "Finished services of the quarter come here with their signed delivery paper. Each vehicle is billed once per quarter." },
    ],
  },
  {
    key: "ask-visit",
    title: "Ask for a visit",
    hint: "Send Core9 a request and follow it",
    steps: [
      { at: "/ds/ask", find: { text: "What do you need?" }, title: "What do you need?", text: "Pick the kind of help, such as a service or a repair." },
      { at: "/ds/ask", find: { text: "Vehicle" }, title: "Which vehicle?", text: "Type its number. You can also give a day that suits you." },
      { at: "/ds/ask", find: { text: "Send request" }, title: "Send it", text: "Your request goes straight to the Core9 team." },
      { at: "/ds/ask", find: { text: "Sent by you" }, title: "Follow it", text: "Your requests stay in this list with their progress." },
    ],
  },
  {
    key: "plan-job",
    needs: "dispatch:edit",
    title: "Send a technician on a job",
    hint: "From the customer's request to the visit",
    steps: [
      { at: "/requests", needs: "requests:create", find: { text: "New request" }, title: "Write down the request", text: "Save what the customer needs. You can turn it into a job with Convert." },
      { at: "/work-orders", needs: "workOrders:create", find: { text: "New work order" }, title: "Or create the job directly", text: "Give it a customer, a title and a due date." },
      { at: "/dispatch", find: heading, title: "Pick a person and a time", text: "Jobs without a time wait in a list. Schedule them, then press Dispatch to send the job to the technician's phone." },
      { at: "/live-map", find: heading, title: "See where they are", text: "The map shows technicians who share their location, and what they are working on." },
      { at: "/work-orders", needs: "workOrders:close", find: heading, title: "Check the work", text: "When the technician finishes, the job is Completed. Open it, check the work and close it." },
    ],
  },
  {
    key: "plan-visit",
    needs: "visits",
    title: "Plan a visit and assign it",
    hint: "Log it first, give it to a technician after",
    steps: [
      { at: "/ds/visit/plan", find: { text: "New visit" }, title: "Log the visit", text: "Pick the vehicle, what is needed and the day. You can stop here: the visit waits under To assign." },
      { at: "/ds/visit/plan", needs: "dispatch:edit", find: { css: 'section[aria-label="Visits bot"]' }, optional: true, title: "Let the bot suggest", text: "It looks for the technician who can be there first. Check the list, then press Give or Approve all." },
      { at: "/ds/visit/plan", needs: "dispatch:edit", find: { css: '[role="tablist"][aria-label="Planned visits"]' }, title: "Or assign it yourself", text: "Press Assign next to a visit and pick the person, day and time. It goes to their phone at once. These lists show where every visit stands." },
      { at: "/ds/visit/plan", find: { text: "Record to finish" }, title: "Finish the record", text: "When the technician's job is done, complete the visit record and submit it. Only then does the service count." },
    ],
  },
  {
    key: "approve",
    needs: "installations:edit",
    title: "Check and approve installations",
    hint: "What waits for an admin",
    steps: [
      { at: "/installations", find: heading, title: "All records", text: "Each record shows what was put in or taken out, with pictures. If something is wrong, open it and put it on hold with a reason." },
      { at: "/installations?status=ON_HOLD", find: heading, title: "On hold", text: "These wait for the technician, who reads your reason and corrects the record." },
      { at: "/installations?status=IN_APPROVAL", needs: "top", find: heading, title: "Waiting for approval", text: "The technician has corrected these. Open one, check it and approve it. Only then is it finished." },
      { at: "/installations/photo-changes", needs: "top", find: heading, title: "Picture changes", text: "A technician wants to replace a picture. Compare the old and the new one, then approve or refuse." },
    ],
  },
  {
    key: "attendance",
    needs: "attendance:edit",
    title: "Set up attendance",
    hint: "Places, people and the daily list",
    steps: [
      { at: "/attendance/places", find: { text: "Add a place" }, title: "Add the places", text: "Put a pin on the office, depot or plant, set the allowed distance and tick who works there. One person can have several places." },
      { at: "/attendance/team", find: heading, title: "Someone works elsewhere?", text: "Switch the location check off for that person, with a reason and a last day. Their picture and location are still saved." },
      { at: "/attendance", find: heading, title: "The daily list", text: "See who started, where and when. If someone forgot to end, you can end their day here." },
    ],
  },
  {
    key: "devices",
    title: "Follow a device",
    hint: "Store, vehicle, repair and back",
    steps: [
      { at: "/ds/devices", find: heading, title: "Every device", text: "Find a device by its number. The label shows where it is now." },
      { at: "/ds/devices", find: { css: 'main table tbody a[href^="/ds/devices/"]' }, press: true, optional: true, title: "Open a device", text: "Press a number, or press Next and I will open this one." },
      { on: /^\/ds\/devices\/[^/]+$/, find: { css: "main h1" }, title: "Its whole life", text: "Which vehicles it was on, when it was repaired and who moved it." },
      { at: "/ds/inventory", find: heading, title: "Store and repair", text: "How many devices are ready, on vehicles and in repair. The Inventory bot lists what needs a decision." },
    ],
  },
  {
    key: "health",
    title: "Find vehicles with a problem",
    hint: "Offline devices and driving alerts",
    steps: [
      { at: "/tower/health", find: heading, title: "Vehicle health", text: "Is each device online, and does it send alerts? This screen puts the vehicles with a problem together." },
      { at: "/tower/health", find: { css: 'nav[aria-label="Vehicle health lists"]' }, title: "Pick a problem", text: "Each tab is a list of vehicles with one kind of problem. Vehicles that are parked or sold can be marked out of use, so they no longer count as a problem." },
      { at: "/tower/safety", find: heading, title: "Safety alerts", text: "Check each alert: valid or false. For a real one, open a follow-up so someone speaks to the driver." },
    ],
  },
  {
    key: "nd",
    title: "Nestlé: from inspection to recovery",
    hint: "Check, watch and repair",
    steps: [
      { at: "/nd/home", find: heading, title: "Start in the Nestlé ND tab", text: "ND has a tab of its own at the top. Its home page shows what waits today." },
      { at: "/nd/entries", find: heading, title: "Check before the trip", text: "A technician sends the vehicle, and the bot tests its device. If something fails, the bot says what to fix." },
      { at: "/nd/tamper", find: heading, title: "Watch the trip", text: "Warnings show vehicles where someone may have disturbed the device, or that sent no alerts at all." },
      { at: "/nd/redo", find: heading, title: "Repair", text: "Fixed devices that were offline too long come here for a repair visit." },
      { at: "/nd/redo?tab=removal", find: heading, title: "Removal", text: "Devices that were offline even longer come here to be taken off the vehicle." },
      { at: "/nd/redo?tab=idle", find: heading, title: "Devices without trips", text: "Devices installed long ago on vehicles that make no trips wait here for your decision." },
      { at: "/nd/chat", find: heading, title: "Talk to the team", text: "Technicians, Core9 and the bot share this chat." },
    ],
  },
  {
    key: "billing",
    title: "Go from finished work to payment",
    hint: "Estimate, billing pack and invoice",
    steps: [
      { at: "/ds/invoicing", find: heading, title: "The billing pack", text: "Finished services of the quarter. Check that each one has its delivery paper, then mark them as billed." },
      { at: "/estimates", needs: "estimates:create", find: heading, title: "Extra work needs an offer", text: "Make an estimate, send it, and create the job once the customer accepts." },
      { at: "/invoices", needs: "invoices:edit", find: heading, title: "Invoices and payments", text: "Issue the invoice and record each payment. Overdue ones are marked in red." },
    ],
  },
  {
    key: "people",
    needs: "users:create",
    title: "Add a person and choose what they see",
    hint: "Users, roles and client access",
    steps: [
      { at: "/roles", find: heading, title: "Roles", text: "A role is a set of rights. Make one if the standard roles do not fit." },
      { at: "/users", find: { text: "Add user" }, title: "Core9 people", text: "Add the person and pick their role. They see only what the role allows." },
      { at: "/ds/users", find: heading, title: "Client people", text: "People of a client get access here. They see only their own fleet." },
    ],
  },
  {
    key: "log-visit",
    needs: "visits",
    title: "Record a visit",
    hint: "Pick the vehicle and say what you did",
    steps: [
      { at: "/ds/visit", find: heading, title: "Pick the vehicle", text: "Type part of its number, then choose service, installation or removal. The form opens filled in." },
      { at: "/ds/visit", title: "Checks and pictures", text: "Go through the checks and take the pictures: before, after and the delivery paper. You can save it and finish later." },
      { at: "/ds/visit", title: "Submit", text: "Press Submit and lock when all is done. Only then does the visit count." },
    ],
  },
];

/** The technician app has a menu of its own. */
export const TECH_TASKS: Task[] = [
  {
    key: "tech-day",
    title: "Your day, step by step",
    hint: "Attendance, jobs and records",
    steps: [
      { at: "/my-attendance", find: heading, title: "Start your day", text: "Go to your place or job, press it in the list and take a picture of yourself. Your location is saved with it." },
      { at: "/my-jobs", find: heading, title: "Your jobs", text: "Open a job to see the address, the steps and what to bring." },
      { at: "/new-installation", find: heading, title: "Record the work", text: "Fill in the vehicle and the device, and take the pictures. If something is missing, put it on hold and finish later." },
      { at: "/my-attendance", find: heading, title: "End your day", text: "Come back here and press End. For a job, say if it is finished or continues later." },
    ],
  },
  {
    key: "tech-picture",
    title: "Change a wrong picture",
    hint: "On a record you already sent",
    steps: [
      { at: "/my-installations", find: { css: 'main a[href^="/my-installations/"]' }, press: true, title: "Open the record", text: "Press the vehicle, or press Next and I will open this one." },
      { on: /^\/my-installations\/[^/]+$/, find: { css: '[aria-label^="Edit "]' }, title: "Press Edit on the picture", text: "Take it again, pick one from the gallery or turn it. Say what was wrong and send it. The old picture stays until an admin approves." },
    ],
  },
];

const pathOf = (href: string) => href.split("?")[0];

/** What this screen is for. */
export function aboutScreen(pathname: string): string | undefined {
  const best = Object.keys(SCREENS)
    .filter((s) => pathname === s || pathname.startsWith(`${s}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (pathname !== best && best === "/ds/fleet") return "Everything about one vehicle: its device, service plan, history and pictures.";
  if (pathname !== best && best === "/ds/devices") return "Everything about one device: where it is and where it has been.";
  return best && SCREENS[best];
}

/**
 * The tasks this person can follow: the first screen must be in their menu and they must have the right to do it. Steps on
 * other closed screens, or that ask for a right they do not have, fall away.
 */
export function tasksFor(hrefs: readonly string[] | "tech", may: (right: Right) => boolean = () => true): Task[] {
  if (hrefs === "tech") return TECH_TASKS;
  const open = new Set(hrefs.map(pathOf));
  return TASKS.filter((t) => open.has(pathOf(t.steps[0].at ?? "")) && (!t.needs || may(t.needs))).map((t) => ({
    ...t,
    steps: t.steps.filter((s) => (!s.at || open.has(pathOf(s.at))) && (!s.needs || may(s.needs))),
  }));
}

/** Is this address the screen of the step? */
export const isOn = (step: Step, pathname: string) => (step.on ? step.on.test(pathname) : !step.at || pathOf(step.at) === pathname);
