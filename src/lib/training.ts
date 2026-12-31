/**
 * Training: a guided tour of every page in a person's own menu, played inside the app by components/training.tsx.
 * The menu already follows roles and rights, so everyone gets the training for their own work, and a client's own people
 * get captions of their own (training-client.ts). A tour only opens pages
 * and points at things: it never saves, sends or deletes anything. A scene whose button or section is not on the page
 * (no rights, or an empty list) is left out.
 */
import { audienceOf } from "./faqs";
import { aboutScreen, type Find } from "./guides";
import { CLIENT_SCENES, CLIENT_SCREENS } from "./training-client";
import type { MenuModule } from "./modules";

export type Scene = { title: string; text: string; find?: Find };

/** One screen of a tour: a menu address (`at`), or a page opened from a link on that screen (`open`). */
export type Stop = {
  at: string;
  open?: { css: string; on: RegExp };
  title: string;
  about: string;
  scenes: Scene[];
};

export type Lesson = { key: string; group: string; title: string; hint: string; stops: Stop[] };

const see = (text: string, title: string, say: string): Scene => ({ find: { text }, title, text: say });
const look = (css: string, title: string, say: string): Scene => ({ find: { css }, title, text: say });
const rows = "main table tbody tr";

/** What to point at on a screen, in the order a person should learn it. */
export const SCENES: Record<string, Scene[]> = {
  "/home": [
    look('[aria-label="How the client is doing"]', "How things stand", "Four figures for the open client. They tell you in a second if today is a normal day."),
    see("Tasks to review", "Tasks to review", "What needs a decision today, sorted by who does it. Urgent ones are in red."),
    see("Send a technician", "Send a technician", "Vehicles that need a visit. Press a line to see exactly which ones."),
    see("Call the transporter", "Call the transporter", "Problems the transporter can often solve without a visit, such as a blocked camera."),
    see("Do from the office", "Do from the office", "Checks and settings you can finish at your desk."),
    see("Shared by all clients", "Shared by all clients", "Jobs, invoices and spare devices belong to no single client, so they have a place of their own."),
  ],
  "/ds/dashboard": [
    look("main .num-strip", "The main figures", "Each counter opens the list behind it."),
    see("Inventory by stage", "Devices by stage", "How many devices are in store, on vehicles and in repair."),
    see("Tampering by component", "Tampering", "Which part of the device people disturb most."),
    see("Current fleet by transporter", "By transporter", "Compare transporters and see where the work is."),
  ],
  "/dashboard": [
    see("Completed work orders", "Finished work", "Jobs completed day by day."),
    see("Technician utilisation", "How busy the team is", "Shows who has room for another job and who has too much."),
    see("Work orders by status", "Where jobs are stuck", "A tall bar shows the step where jobs wait."),
  ],
  "/tower/health": [
    see("How long they have been offline", "Offline for how long?", "One day can be a parked vehicle. Many days usually means a visit."),
    look('nav[aria-label="Vehicle health lists"]', "One list per problem", "Offline, no alerts, camera blocked or device fault. Pick a list and work through it."),
    look(rows, "One vehicle per line", "You see when it was last online, its last alert, and what you can do about it."),
    look('[aria-label="Vehicle health bot"]', "The bot helps", "It writes the message for each transporter, ready to copy, and prepares the next step. Anything big waits for your approval."),
  ],
  "/tower/live": [
    look('[aria-label="Vehicles to watch"]', "Pick a vehicle", "Vehicles that are online come first. You can try one that is offline, but its cameras may not answer."),
    see("Watch live", "Watch live", "Tick the cameras you need, then press this. The video uses the vehicle's SIM data, so press Stop when you have seen enough."),
  ],
  "/tower/safety": [
    look('[aria-label="Safety lists"]', "Alerts, vehicles, follow-ups", "Start with the alerts, then look at the vehicles with the most risk."),
    look('[aria-label="Severity"]', "Serious ones first", "Choose High to see only the dangerous alerts."),
    look(rows, "Review each alert", "Say if it is valid or false. For a valid one, open a follow-up so someone talks to the driver."),
    look('[aria-label="Safety bot"]', "The bot helps", "It points out vehicles with risky driving, cameras that report too much, and follow-ups without news."),
  ],
  "/tower/shifts": [
    look('nav[aria-label="Driver shift lists"]', "Start with Over 4 hours", "These vehicles drove too long with the same driver. Then look at Change not confirmed."),
    look(rows, "One vehicle per line", "The bar shows when it drove. Press Open to see each drive with a picture of the driver."),
  ],
  "/tower/trends": [
    look('nav[aria-label="Period"]', "Choose the period", "Six months is a good start. Every number is per vehicle in service, so a growing fleet stays comparable."),
    see("Key findings", "What stands out", "Read these first. Each one opens the list behind it."),
    look('nav[aria-label="Trend lists"]', "Go deeper", "Priority shows who needs action first. The other lists show vehicles, transporters, alert types and tampering."),
  ],
  "/work-orders": [
    see("New work order", "Create a job", "Choose the customer, write what is needed and set a due date."),
    look(rows, "Follow a job", "The label shows how far it is: new, scheduled, started, completed or closed."),
    look('[aria-label="Dispatch bot"]', "The bot helps", "It suggests who can take a job and when, and plans missed visits again. You approve first."),
  ],
  "/requests": [
    see("New request", "Write it down", "Save what the customer asked for, also when you do not plan it yet."),
    look(rows, "Turn it into a job", "Open a request and press Convert. The details are taken over."),
    look('[aria-label="Requests bot"]', "The bot helps", "It prepares work orders for new requests, and warns when a request may already have a job."),
  ],
  "/dispatch": [
    see("Unscheduled", "Jobs without a time", "These still need a person and a time. Drag one to a technician, or open it."),
    see("Today", "Move through the days", "Go to another day, and come back to today with this button."),
  ],
  "/maintenance": [
    see("New plan", "Make a plan", "Say what must be done and how often."),
    see("Create due work orders", "Make the jobs now", "The app makes them by itself. Use this only if you do not want to wait."),
  ],
  "/ds/visit/plan": [
    see("New visit", "Log it first", "Pick the vehicle and what it needs. You can save it without a technician."),
    look('[role="tablist"][aria-label="Planned visits"]', "Where every visit stands", "To assign, with a technician, started, and record to finish. Work from left to right."),
    look('[aria-label="Visits bot"]', "The bot helps", "It suggests who can go and when. Nothing is given to anyone until you approve."),
  ],
  "/ds/field": [
    see("New entry", "Record new work", "Start here for a service, an installation or a removal."),
    see("Still to service this quarter", "Vehicles still to do", "These need their service before the quarter ends."),
    see("My visits missing", "Finish these", "A visit without its delivery paper or pictures is not complete."),
    see("Open tampering cases", "Open cases", "Vehicles where someone disturbed the device and it is not settled yet."),
  ],
  "/ds/visit": [look("main input", "Find the vehicle", "Type part of its number and choose it. Then say what you did, and the form opens filled in.")],
  "/ds/records/paste": [
    look("main textarea", "Paste the message", "Copy a message from the field and put it here."),
    see("Read message", "Let the app read it", "It fills in the vehicle, the work and the date. You check it before it counts."),
  ],
  "/ds/service": [
    look("main .num-strip", "This quarter", "Done, due and missed. Press a counter to see its vehicles."),
    see("Quarterly cycle", "The quarterly cycle", "Every vehicle gets one service each quarter. Start with the missed ones."),
    see("Extra visits", "Extra visits", "A second visit in the same quarter is listed here and is not billed again as a service."),
    see("Tampering cases", "Tampering cases", "Open a case, add what you found, and close it when it is settled."),
    look('[aria-label="Service bot"]', "The bot helps", "It plans service visits, and lists finished work that still has no visit record."),
  ],
  "/installations": [
    look('[aria-label="Record type"]', "What kind of work", "New installations, removals and tampering each have their own list."),
    look(rows, "One record per line", "Open it to see the device, the pictures and the checklist."),
    look('[aria-label="Installations bot"]', "The bot helps", "It lists records to approve, records that are too long on hold, and records with something missing."),
  ],
  "/installations?status=IN_APPROVAL": [look(rows, "Check and approve", "Open the record and compare it with your reason for the hold. A super admin approves it or sends it back.")],
  "/installations?status=ON_HOLD": [look(rows, "Waiting for the technician", "They read your reason, correct the record and send it again.")],
  "/installations/drivesense": [
    look('main [aria-label="Sections"]', "Installed, moved, replaced", "Each kind of work has its own list. The backlog shows vehicles that still wait."),
    see("New Installation per month", "Month by month", "How many devices went in each month."),
    see("By transporter", "By transporter", "Who has the most installations."),
  ],
  "/installations/photo-changes": [look('main [aria-label="Picture changes"]', "Waiting and decided", "Compare the old and the new picture. The old one stays until a super admin approves.")],
  "/ds/pictures": [look("main input, main select", "Find a picture", "Search by vehicle or choose a kind of picture. Press a picture to open its visit.")],
  "/attendance": [
    see("Whole month", "The whole month", "Switch from one day to the month, for hours and absences."),
    see("Export Excel", "Take it to Excel", "Download the list for payroll. This button is on most lists."),
  ],
  "/attendance/places": [see("Add a place", "Add a place", "Put a pin on the map, set the allowed distance and tick who works there.")],
  "/attendance/team": [look(rows, "One person per line", "Switch the check off with a reason and a last day. The picture and location are still saved.")],
  "/live-map": [see("Technicians", "Your technicians", "Press a name to find the person on the map. Someone without a location is not sharing it.")],
  "/live-map/jobs": [look("main input, main select", "Pick the day", "Compare the place where a job was started with the place of the vehicle.")],
  "/ds/devices": [
    look("main .num-strip", "Where devices are", "In store, on vehicles, in repair or lost."),
    see("Register device", "Add a device", "Do this when a new device arrives, before it goes on a vehicle."),
    see("Ownership dashboard", "Who owns it", "Devices owned by Core9 and by the client are counted apart."),
  ],
  "/ds/inventory": [
    see("Stock dashboard", "Stock", "What is ready, what is in use and what is in repair."),
    see("Transaction log", "Every movement", "Who moved which device, and when."),
    look('[aria-label="Inventory bot"]', "The bot helps", "It finds spares for waiting vehicles, and devices nobody uses."),
    see("Upload sold devices", "Devices you sold", "Upload the Excel list. The bot matches each device to a vehicle."),
  ],
  "/devices": [
    see("Upload Excel", "Add many at once", "Start from the sample file, fill it in and upload it."),
    look(rows, "What technicians can pick", "Only devices in this list can be chosen in the technician app."),
  ],
  "/ds/fleet": [
    look("main .num-strip", "The fleet in numbers", "Press a counter to filter the list."),
    look('main [aria-label="Sections"]', "Three ways to look", "By vehicle, by transporter or by region."),
    look(rows, "One vehicle per line", "The labels show if a device is fitted and if the service is done."),
    look('[aria-label="Fleet bot"]', "The bot helps", "It finds vehicles without a device, wrong numbers, missing details and vehicles that are listed twice."),
  ],
  "/assets": [
    see("New asset", "Add equipment", "Link it to a customer, so its history stays together."),
    look(rows, "Warranty and last service", "Check these before you send someone."),
  ],
  "/customers": [
    see("New customer", "Add a customer", "Name, contact and address. Jobs and invoices need a customer."),
    look(rows, "Everything of one customer", "Open one to see its places, equipment and work."),
  ],
  "/ds/invoicing": [
    look("main .num-strip", "Ready to bill?", "Finished services, and how many still miss their delivery paper."),
    see("Upload delivery challans in bulk", "Add the papers", "Drop many delivery challans at once. The app matches them to the visits."),
    look(rows, "Each vehicle once", "A vehicle is billed one time per quarter, also when it was visited twice."),
    look('[aria-label="Billing bot"]', "The bot helps", "It lists visits that are ready to bill, and visits that still need their delivery challan."),
  ],
  "/estimates": [
    see("New estimate", "Make an offer", "Add services and parts from the catalog and send it."),
    look(rows, "Follow the answer", "Once the customer accepts, turn the estimate into a job."),
  ],
  "/invoices": [
    look("main .num-strip", "What is open", "Paid, waiting and overdue."),
    look(rows, "Record a payment", "Open the invoice and add the payment. The balance changes by itself."),
    look('[aria-label="Invoices bot"]', "The bot helps", "It makes draft invoices for closed jobs, and writes reminders for late ones. You send them yourself."),
  ],
  "/catalog": [see("New item", "Add a service or part", "Set the price and tax once. Estimates and invoices use it.")],
  "/ds/reports": [
    see("Excel", "Download", "Every report comes as Excel, CSV or PDF."),
    see("Installation performance", "Installation performance", "How fast installations were done, and where they wait."),
  ],
  "/reports": [see("Show", "Choose the dates", "Pick a period first, then press Show."), see("Export to Excel", "Download", "The file has the same dates as the screen.")],
  "/ds/activity": [see("Audit trail", "Who changed what", "Every change with the person and the time. Nobody can edit this list."), see("Apply", "Narrow it down", "Choose a person or a date, then press Apply.")],
  "/users": [
    see("Add user", "Add a person", "Choose the role with care: it decides everything the person can see."),
    look(rows, "Someone left?", "Switch the account off. The work they did stays."),
  ],
  "/roles": [see("Create role", "A role of your own", "Tick only the rights the person needs."), look(rows, "Who has which role", "See the rights and members of each role.")],
  "/ds/users": [
    see("People", "People", "Everyone who can see this client."),
    see("Access requests", "Requests", "People who asked for access. Approve or refuse them here."),
    see("Add from DriveSense", "Take people over", "Pick people who already use DriveSense. They cannot sign in until you give them a password."),
    see("Sign-in log", "Sign-in log", "When someone signed in, and from where."),
  ],
  "/ds/admin": [
    see("Export center", "Export center", "Download any list of this client."),
    see("Bulk import", "Bulk import", "Load many records from one file. You see the result before it is saved."),
    see("Job Tracker & Zoho", "Connections", "Shows if the links to other systems work, and when they last ran."),
    see("Backup", "Backup", "Download a copy of the data."),
  ],
  "/settings": [
    see("Company profile", "Your company", "The name, logo and address on your invoices."),
    see("Regional settings", "Region", "Time zone, currency and tax."),
    see("Job completion", "When is a job done?", "Decide what a technician must add before a job can be finished."),
  ],
  "/settings/connections": [
    look("main section", "One card for each system", "Working means its data comes in. Not connected means its data is missing in the app."),
    see("Set up", "Enter a login", "The login is tested first and then saved encrypted. Nobody can read the password again."),
  ],
  "/settings/live": [
    look("main section", "What runs", "Press Pause to stop a function and Play to start it again. It counts for all clients."),
  ],
  "/settings/emails": [
    see("New scheduled email", "Send a report by itself", "Choose the client, the people, the days and the time. Each email holds one client only."),
  ],
  "/checklists": [see("New template", "Make a checklist", "Write the steps once. Technicians tick them off on every job of that kind.")],
  "/companies": [look(rows, "Companies", "Each company has its own people and data. They never see each other.")],
  "/mobile-app": [see("Version", "A new version", "Upload the app file and say what changed. Technicians read it in the app.")],
  "/nd/home": [
    look('[aria-label="How the client is doing"]', "ND today", "The most important figures of the ND service."),
    see("Tasks to review", "Tasks to review", "Start here every morning and work through the list."),
  ],
  "/nd/tamper": [
    look('[aria-label="Trip monitoring tabs"]', "Three lists", "Warnings, vehicles without any alert, and all trips."),
    look(rows, "Read a warning", "The vehicle, its latest alert and where it happened. Call the transporter if it looks wrong."),
  ],
  "/nd/tamper?tab=zero": [look(rows, "Too quiet", "A vehicle on a long trip without a single alert may have a covered camera.")],
  "/nd/tamper?tab=trips": [look(rows, "Every trip", "All active trips with their alerts.")],
  "/nd/sites": [look("main input[type=checkbox], main [role=checkbox], main [role=switch]", "Tick the plants", "Only vehicles from these plants are followed. Press Save after a change.")],
  "/nd/entries": [
    see("New entry", "Send a vehicle", "Type the vehicle, and the bot tests its device."),
    look(rows, "Read the result", "Passed means it can go. If it failed, the bot says what to repair."),
  ],
  "/nd/settings": [
    see("Checks", "Which checks", "Choose the alerts that must work before a trip."),
    see("What the bot will say", "The bot's words", "This is what the technician reads for each problem."),
    see("Reset to defaults", "Go back", "Brings back the standard rules."),
  ],
  "/nd/redo": [
    look('[aria-label="Device recovery lists"]', "Repair or remove", "Redo is for a repair visit. Removal is for devices that were offline far too long."),
    see("Add devices", "Permanent devices", "Give the numbers of the devices that stay on a vehicle. Only those are followed."),
    see("Limits and teams", "Limits and teams", "After how many days, and who gets the work."),
    look('[aria-label="Device recovery bot"]', "The bot helps", "It checks every day and sends the vehicle to the right team."),
  ],
  "/nd/redo?tab=removal": [look(rows, "To be taken off", "Plan the removal, then record it when the device is back.")],
  "/nd/redo?tab=idle": [
    look(rows, "Installed long ago, no trips", "The bot compares the installation date with the trips. The longest waiting is on top."),
    see("Upload vehicle list", "The vehicle list", "The Vehicle Information file from DriveSense. Upload a new one now and then."),
  ],
  "/nd/redo?tab=devices": [look(rows, "All permanent devices", "Online or not, and since when.")],
  "/nd/redo?tab=history": [look(rows, "What was done", "Every repair and removal that is finished.")],
  "/nd/chat": [look("main textarea, main input", "Write here", "Send a vehicle number and the bot checks it. Write a normal message to talk to the team.")],
  "/ds/ask": [
    see("What do you need?", "What do you need?", "Pick the kind of help, such as a service or a repair."),
    see("Vehicle", "Which vehicle?", "Type its number."),
    see("Day that suits you", "A day that suits you", "You can leave this empty."),
    see("Send request", "Send it", "It goes straight to the Core9 team. You can follow it on this page."),
  ],
};

/** What a list in the address is for, where the screen's own text is too general. */
const LISTS: Record<string, string> = {
  "/nd/tamper?tab=zero": "Vehicles on a trip that sent no alert at all.",
  "/nd/tamper?tab=trips": "All ND trips with their alerts.",
  "/nd/redo?tab=removal": "Devices that were offline so long that they should be taken off the vehicle.",
  "/nd/redo?tab=idle": "Devices that were installed long ago, on vehicles that make no trips.",
  "/nd/redo?tab=devices": "The list of devices that stay on a vehicle for good.",
  "/nd/redo?tab=history": "Finished repairs and removals.",
  "/installations?status=IN_APPROVAL": "Records the technician has corrected after a hold. They count once a super admin approves them.",
  "/installations?status=ON_HOLD": "Records that were sent back, with the reason.",
};

type Page = Omit<Stop, "at" | "open"> & { css: string; on: RegExp };
const row = (path: string) => `main table tbody a[href^="${path}/"]`;
const one = (path: string) => new RegExp(`^${path}/[^/]+$`);

/** Pages that are not in the menu, opened from a link on a menu screen. Without the link (no rights, empty list) they are skipped. */
export const PAGES: Record<string, Page[]> = {
  "/ds/fleet": [
    {
      css: `${row("/ds/fleet")}:not([href$="/new"]):not([href$="/move"])`,
      on: /^\/ds\/fleet\/(?!new$|move$)[^/]+$/,
      title: "One vehicle",
      about: "Everything about one vehicle: its device, service plan, history and pictures.",
      scenes: [
        see("Service cycle", "Service cycle", "The plan and all service visits of this vehicle."),
        see("Overall life", "Its whole life", "Installations, services, swaps and tampering, in order."),
        see("Log service", "Record a visit from here", "The form opens with this vehicle filled in."),
      ],
    },
    { css: 'main a[href="/ds/fleet/new"]', on: /^\/ds\/fleet\/new$/, title: "Add a vehicle", about: "Type the number, fleet and transporter. A new vehicle then waits for its device.", scenes: [] },
    {
      css: 'main a[href^="/ds/fleet/move"]',
      on: /^\/ds\/fleet\/move$/,
      title: "Move vehicles",
      about: "Only super admins can do this. Pick the vehicles and where they go. You see a preview first, and a move can be undone.",
      scenes: [],
    },
  ],
  "/ds/devices": [
    {
      css: `${row("/ds/devices")}:not([href$="/new"])`,
      on: /^\/ds\/devices\/(?!new$)[^/]+$/,
      title: "One device",
      about: "Everything about one device: where it is and where it has been.",
      scenes: [see("Lifecycle", "Its life", "Store, vehicle, repair and back, with dates."), see("Records naming this device", "Its visits", "Every visit where this device was used.")],
    },
    { css: 'main a[href="/ds/devices/new"]', on: /^\/ds\/devices\/new$/, title: "Register a device", about: "Type the serial number and the model, and say who owns it and where it is.", scenes: [] },
  ],
  "/work-orders": [
    {
      css: row("/work-orders"),
      on: one("/work-orders"),
      title: "One job",
      about: "Everything about one job, from the plan to the signature.",
      scenes: [
        see("Status timeline", "What happened when", "Every step of the job with its time."),
        see("Services & parts", "Services and parts", "What was used. This goes on the invoice."),
        see("Checklist", "Checklist", "What the technician ticked off."),
        see("Documents & signature", "Pictures and signature", "Check these before you close the job."),
        see("Where the technician was", "Where the technician was", "The place where the job was started and ended."),
      ],
    },
  ],
  "/installations": [
    {
      css: row("/installations"),
      on: /^\/installations\/(?!drivesense$|photo-changes$)[^/]+$/,
      title: "One record",
      about: "What was put in or taken out, by whom, with all pictures.",
      scenes: [see("Details", "Details", "Vehicle, device, place and technician."), see("Service checklist", "Checklist", "What the technician tested before leaving."), see("Put on hold", "Something wrong?", "Put it on hold and write why. The technician corrects it and sends it again.")],
    },
  ],
  "/ds/service": [
    {
      css: 'main a[href^="/ds/records/"]:not([href*="/new"]):not([href*="/paste"]):not([href*="/verify"]):not([href$="/edit"])',
      on: /^\/ds\/records\/(?!new$|paste$|verify$)[^/]+$/,
      title: "One visit",
      about: "The record of one visit: checks, pictures and signatures. It counts once it is submitted.",
      scenes: [],
    },
  ],
  "/customers": [
    {
      css: row("/customers"),
      on: one("/customers"),
      title: "One customer",
      about: "Places, equipment and work of one customer.",
      scenes: [see("Service addresses", "Places", "Every address where you work for this customer."), see("Assets", "Equipment", "What the customer has, and where."), see("Work history", "Work so far", "All jobs for this customer.")],
    },
  ],
  "/assets": [{ css: row("/assets"), on: one("/assets"), title: "One asset", about: "One piece of equipment: its customer, warranty and history.", scenes: [see("Service history", "Service history", "Every job done on it.")] }],
  "/estimates": [{ css: row("/estimates"), on: one("/estimates"), title: "One estimate", about: "The lines, the total and the customer's answer.", scenes: [] }],
  "/invoices": [{ css: row("/invoices"), on: one("/invoices"), title: "One invoice", about: "The lines, the payments and what is still open.", scenes: [see("Payments", "Payments", "Add each payment here."), see("Balance", "Balance", "What the customer still has to pay.")] }],
  "/ds/invoicing": [{ css: 'main a[href^="/ds/invoicing/delivery-notes"]', on: /^\/ds\/invoicing\/delivery-notes$/, title: "Delivery papers", about: "All delivery challans of the quarter in one place.", scenes: [] }],
  "/nd/entries": [{ css: row("/nd/entries"), on: one("/nd/entries"), title: "One inspection", about: "Every check of one vehicle before its trip, with the pictures.", scenes: [see("Vehicle test", "The test", "What the bot checked, and the result of each try."), see("Files", "Files", "Pictures and videos from the technician.")] }],
};

/** The frame around every page of the office and client app. */
const frame = (home: string): Lesson => ({
  key: "start",
  group: "Start here",
  title: "Find your way around",
  hint: "The parts you see on every page",
  stops: [
    {
      at: home,
      title: "Welcome",
      about: "This training shows you every page you can open. It only looks: nothing is saved, sent or deleted. Press Pause at any time to try something yourself.",
      scenes: [
        look('nav[aria-label="Open clients"]', "Your clients", "Each open client has a place in this bar. The lit one is the client you are working in."),
        look('nav[aria-label="Modules"]', "The main menu", "Each button is one part of the app. Point at it to see its pages."),
        look("[data-side-menu]", "The pages of this part", "The side menu shows what is inside the part you opened. You can fold it away."),
        look('header input[type="search"], header [aria-label*="plate" i], header input', "Search", "Type a vehicle or device number, and go straight to it."),
        look('header button[aria-label*="otification"]', "Messages for you", "New jobs, requests and answers. The number shows how many you have not read."),
        look('header button[aria-label="Help"]', "Help", "Explains the open page, shows how to do a task and answers questions. This training is here too."),
      ],
    },
  ],
});

const techStop = (at: string, title: string, scenes: Scene[]): Stop => ({ at, title, about: aboutScreen(at) ?? "", scenes });

/** The technician app has a menu of its own. */
export const TECH_LESSONS: Lesson[] = [
  {
    key: "/my-attendance",
    group: "Your day",
    title: "Start and end your work",
    hint: "Attendance with a picture",
    stops: [
      techStop("/my-attendance", "Attendance", [
        see("Where are you working?", "Choose your place", "Pick your office, plant or job. You must be there, because the app checks your location."),
        see("Last two weeks", "Your last days", "Check your hours. Tell the office if a day is wrong."),
        look("nav[aria-label='Field app']", "Your menu", "Jobs, attendance, new entry and your account are always at the bottom."),
      ]),
    ],
  },
  {
    key: "/my-jobs",
    group: "Your day",
    title: "Do a job",
    hint: "Open it, start it and finish it",
    stops: [
      techStop("/my-jobs", "My jobs", [
        look('main a[href^="/my-jobs/"]', "Open a job", "You see the address, what to do and what to bring."),
        see("Carried over", "Carried over", "Jobs from an earlier day that are not finished."),
        see("On hold", "On hold", "Records the office sent back. Read the reason and correct them first."),
      ]),
      {
        at: "/my-jobs",
        open: { css: 'main a[href^="/my-jobs/"]', on: one("/my-jobs") },
        title: "One job",
        about: "Press Start when you arrive and End when you are done. Your place is saved with both. Without internet the app keeps your work and sends it later.",
        scenes: [],
      },
    ],
  },
  {
    key: "/new-installation",
    group: "Your day",
    title: "Record an installation",
    hint: "Details, checklist and pictures",
    stops: [
      techStop("/new-installation", "New entry", [
        see("Service checklist", "Test before you leave", "Go through every check. The office sees the result."),
        see("Front", "Take the pictures", "Hold the phone straight and make sure the number can be read."),
      ]),
    ],
  },
  {
    key: "/my-installations",
    group: "Your day",
    title: "Records you sent",
    hint: "Look back and correct a picture",
    stops: [
      techStop("/my-installations", "Completed jobs", []),
      {
        at: "/my-installations",
        open: { css: 'main a[href^="/my-installations/"]', on: one("/my-installations") },
        title: "One record",
        about: "Everything you sent for this vehicle.",
        scenes: [look('main [aria-label^="Edit "]', "Wrong picture?", "Press Edit, take it again and say what was wrong. The old one stays until an admin approves.")],
      },
      techStop("/account", "Account", []),
    ],
  },
];

const pathOf = (href: string) => href.split("?")[0];

/** Every page of this person's menu, one lesson per menu entry, in menu order. */
export function trainingFor(menu: MenuModule[] | "tech"): Lesson[] {
  if (menu === "tech") return TECH_LESSONS;
  const home = menu[0]?.pages[0]?.tabs[0]?.href;
  if (!home) return [];
  const client = audienceOf(menu.flatMap((m) => m.pages.flatMap((p) => p.tabs.map((t) => t.href)))) === "client";
  const about = (href: string) => (client && CLIENT_SCREENS[href]) || LISTS[href] || aboutScreen(pathOf(href));
  const scenes = (href: string) => (client && CLIENT_SCENES[href]) || SCENES[href] || [];
  const lessons = menu.flatMap((m) =>
    m.pages.map((p): Lesson => ({
      key: p.tabs[0].href,
      group: m.label,
      title: p.label,
      hint: p.hint,
      stops: p.tabs.flatMap((t): Stop[] => [
        { at: t.href, title: t.label, about: about(t.href) ?? p.hint, scenes: scenes(t.href) },
        ...(PAGES[t.href] ?? []).map(({ css, on, ...page }) => ({ at: t.href, open: { css, on }, ...page })),
      ]),
    })),
  );
  return [frame(home), ...lessons];
}

/** Is this address the screen of the stop? A list in the address ("?tab=removal") counts too. */
export function onStop(stop: Stop, pathname: string, search: string): boolean {
  if (stop.open) return stop.open.on.test(pathname);
  const [path, query] = stop.at.split("?");
  if (path !== pathname) return false;
  const now = new URLSearchParams(search);
  if (!query) return !now.has("tab") && !now.has("status");
  return [...new URLSearchParams(query)].every(([k, v]) => now.get(k) === v);
}

/** How long a caption stays, so it can be read twice at a calm pace. */
export const readingMs = (scene: Scene) => 2_000 + (scene.title.length + scene.text.length) * 52;

/** A rough length for the list, in whole minutes. */
export const minutesOf = (lesson: Lesson) =>
  Math.max(1, Math.round(lesson.stops.reduce((ms, s) => ms + [{ title: s.title, text: s.about }, ...s.scenes].reduce((n, x) => n + readingMs(x), 0), 0) / 60_000));
