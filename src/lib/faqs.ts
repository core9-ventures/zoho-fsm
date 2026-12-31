/**
 * Questions people ask, shown in the Help column. Each person gets only the ones for their own work: `who` is the kind of
 * person, `needs` the screens that must be in their menu. The menu already follows roles and rights, so a custom role is
 * covered too.
 */
export type Audience = "office" | "client" | "field" | "tech" | "nd";
export type Faq = {
  q: string;
  a: string;
  who: readonly Audience[];
  /** All of these must be in the person's menu. */
  needs?: readonly string[];
  /** The screen where this is done; also the screen where the question comes first. */
  at?: string;
  /** A guided task (lib/guides.ts) that shows it. */
  task?: string;
};

const OFFICE = ["office"] as const;
const CLIENT = ["client"] as const;
const FIELD = ["field"] as const;
const TECH = ["tech"] as const;

export const FAQS: Faq[] = [
  // Office
  { who: OFFICE, needs: ["/ds/service"], at: "/ds/service", task: "service-life", q: "When is a vehicle marked as missed?", a: "Each vehicle needs one service every quarter. If a quarter ends without one, the vehicle is missed until its next service." },
  { who: OFFICE, needs: ["/ds/service"], at: "/ds/service", q: "Why does a vehicle still show as due after a visit?", a: "The visit is not submitted yet. A saved visit is only a draft. It counts after Submit and lock." },
  { who: OFFICE, needs: ["/ds/fleet"], at: "/ds/fleet", q: "How do I take a vehicle out of the counters?", a: "Open the vehicle and press Remove. Its history stays, and you can bring it back later. This needs admin rights." },
  { who: OFFICE, needs: ["/ds/fleet"], at: "/ds/fleet", q: "Who can move a vehicle to another fleet?", a: "Only a super admin. The history moves with the vehicle, and the move can be undone." },
  { who: OFFICE, needs: ["/work-orders"], at: "/work-orders", task: "plan-job", q: "How do I send a technician on a job?", a: "Create a work order, give it a person and a time on the Dispatch board, then press Dispatch. The technician sees it on their phone." },
  { who: OFFICE, needs: ["/ds/visit/plan"], at: "/ds/visit/plan", task: "plan-visit", q: "Can I log a visit now and assign it later?", a: "Yes. Press New visit in Plan visits and save it. It waits under To assign until someone gives it to a technician." },
  { who: OFFICE, needs: ["/ds/visit/plan"], at: "/ds/visit/plan", q: "Who may assign a visit?", a: "Admins and dispatchers. In a role of your own, the right to edit the dispatch decides it. Others can log a visit, and the office is told." },
  { who: OFFICE, needs: ["/ds/visit/plan"], at: "/ds/visit/plan", q: "What does the Visits bot do?", a: "It suggests a technician and a time for every waiting visit, reminds of late ones and lists records to finish. Nothing is assigned until you approve." },
  { who: OFFICE, needs: ["/requests"], at: "/requests", q: "How does a request become a job?", a: "Open the request and press Convert. The customer and the details are taken over." },
  { who: OFFICE, needs: ["/installations"], at: "/installations", q: "The work is not good. How do I send it back?", a: "Open the record, press Put on hold and write what is wrong. The technician reads it, corrects it and sends it again." },
  { who: OFFICE, needs: ["/installations"], at: "/installations", task: "approve", q: "Why can I not approve this record?", a: "A record that was put on hold can only be approved by a super admin, after the technician has corrected it." },
  { who: OFFICE, needs: ["/installations/photo-changes"], at: "/installations/photo-changes", q: "A technician changed a picture. What happens now?", a: "The old picture stays until a super admin approves the new one. If it is refused, the technician reads the reason." },
  { who: OFFICE, needs: ["/attendance"], at: "/attendance", q: "A technician forgot to end the day. What now?", a: "Press Forgot to end? next to their name, set the time and write a reason. The day then shows that the office ended it." },
  { who: OFFICE, needs: ["/attendance/team"], at: "/attendance/team", task: "attendance", q: "A technician works at another place today. What do I do?", a: "Add that place for them under Work places, or switch the location check off with a last day. Picture and location are still saved." },
  { who: OFFICE, needs: ["/ds/devices"], at: "/ds/devices", task: "devices", q: "Where is a device now?", a: "Type its number in the search at the top. Its page shows the vehicle, store or repair it is in, and where it was before." },
  { who: OFFICE, needs: ["/ds/inventory"], at: "/ds/inventory", q: "We sold devices to a client. How do I track them?", a: "Press Upload sold devices in Inventory and pick the Excel file. The bot matches each device to a vehicle and lists the ones not in use." },
  { who: OFFICE, needs: ["/ds/pictures"], at: "/ds/pictures", q: "How do I add old before and after pictures?", a: "Open Photo library and drop the pictures or folders there. The vehicle is read from the names, and you choose it where a name says nothing. Then press Upload." },
  { who: OFFICE, needs: ["/installations/drivesense"], at: "/installations/drivesense", q: "How do I add an installation from years ago?", a: "Press Add old installation. It goes into the history of the vehicle, and the device fitted today does not change. For many, use Bulk import." },
  { who: OFFICE, needs: ["/tower/health"], at: "/tower/health", task: "health", q: "A parked vehicle shows as offline. Can I hide it?", a: "Mark it as out of use. It leaves the health counters until you put it back in use." },
  { who: OFFICE, needs: ["/nd/redo"], at: "/nd/redo", task: "nd", q: "When does an ND device come to Device recovery?", a: "When a fixed device is offline for more days than the limit set in Limits and teams. First it is a repair, later a removal." },
  { who: OFFICE, needs: ["/ds/invoicing"], at: "/ds/invoicing", task: "billing", q: "How do I get everything for the bill?", a: "Open the billing pack and pick the quarter. Add missing challans, then download the vehicle list and all challans in one file." },
  { who: OFFICE, needs: ["/users"], at: "/users", task: "people", q: "How do I decide what someone can see?", a: "Pick a role for them in Users. For a set of rights of your own, create a role first. They only see screens their role allows." },
  { who: OFFICE, needs: ["/ds/users"], at: "/ds/users", q: "How do I give a client a login?", a: "Add the person under Client access and pick their company. They see only their own vehicles." },
  { who: OFFICE, needs: ["/users"], at: "/users", q: "Someone forgot their password. What do I do?", a: "Find them in Users and press Reset password. They can change it later in their account." },
  { who: OFFICE, needs: ["/companies"], at: "/ds/clients", q: "How do I add a new client?", a: "Open Clients at the top left and press Add a new client. It gets its own vehicles, users and numbers." },
  { who: OFFICE, needs: ["/companies"], at: "/ds/clients", q: "How do I archive or delete a client?", a: "Open Clients and press Manage clients. Archive closes a client and keeps its data. Delete takes it out of the app. Both can be restored." },

  // The client's own people
  { who: CLIENT, needs: ["/ds/ask"], at: "/ds/ask", task: "ask-visit", q: "How do I ask for a visit?", a: "Open Ask for a visit, say what you need and for which vehicle, and send it. The Core9 team gets it at once." },
  { who: CLIENT, needs: ["/ds/ask"], at: "/ds/ask", q: "Where do I see what happened to my request?", a: "Under Sent by you, on the same screen. Each request shows its progress." },
  { who: CLIENT, needs: ["/ds/fleet"], at: "/ds/fleet", task: "service-life", q: "What do Serviced, Service due and Service missed mean?", a: "Serviced: the visit of this quarter is done. Due: it still has to be done this quarter. Missed: last quarter ended without a visit." },
  { who: CLIENT, needs: ["/ds/fleet"], at: "/ds/fleet", q: "When was my vehicle last serviced?", a: "Open the vehicle and look at Service cycle. It shows the last visit and the date of the next one." },
  { who: CLIENT, needs: ["/ds/pictures"], at: "/ds/pictures", q: "Can I see pictures of the work?", a: "Yes. Open Photos and search for the vehicle number." },
  { who: CLIENT, needs: ["/ds/reports"], at: "/ds/reports", q: "How do I download my numbers?", a: "Open Reports and pick a report. If you may export data, lists also have an Export Excel button." },

  // DriveSense field team
  { who: FIELD, needs: ["/ds/visit"], at: "/ds/visit", task: "log-visit", q: "How do I record a visit?", a: "Press Log a visit, pick the vehicle and what you did, fill in the checks and take the pictures. Then press Submit and lock." },
  { who: FIELD, needs: ["/ds/visit"], at: "/ds/visit", q: "I have no signal. Is my visit lost?", a: "No. It stays on this phone as a draft and is sent when the signal is back. Keep using the same phone." },
  { who: FIELD, needs: ["/ds/field"], at: "/ds/field", q: "I sent a visit with a mistake. What now?", a: "Open the visit and press Request a correction. An admin opens it for you, then you can fix it." },

  // Technicians
  { who: TECH, at: "/my-attendance", task: "tech-day", q: "How do I start my day?", a: "Go to your place or job, open Attendance and press the place in the list. Take a picture of yourself and allow your location." },
  { who: TECH, at: "/my-attendance", q: "It says I am too far away. What do I do?", a: "Go closer to your place or job, wait a moment for a good location and try again. Working somewhere else today? Ask the office to add the place." },
  { who: TECH, at: "/my-attendance", q: "I work at two places today. How do I do that?", a: "End your work at the first place, then start at the second one. Each place is saved with its own hours." },
  { who: TECH, at: "/my-installations", task: "tech-picture", q: "I took a wrong picture. Can I change it?", a: "Yes. Open the record and press Edit on the picture. Send the new one with a reason. It changes once an admin approves." },
  { who: TECH, at: "/new-installation", q: "Something is missing. Can I finish later?", a: "Yes. Put the entry on hold and say what is missing. Open it again to finish it." },
  { who: TECH, at: "/my-installations", q: "The office put my work on hold. What do I do?", a: "Open the record and read the reason. Correct it and complete it again. An admin then checks it." },

  // Nestlé inspection team
  { who: ["nd"], at: "/nd/chat", q: "How do I check a vehicle before its trip?", a: "Send its number in the team chat. The bot tests the device and answers in the chat." },
  { who: ["nd"], at: "/nd/chat", q: "The test failed. What do I do?", a: "Do what the bot tells you, then ask it to check again. After too many failed tests the Core9 team takes over." },
  { who: ["nd"], at: "/nd/entries", q: "Where are my earlier checks?", a: "Open Inspections. Every vehicle you sent is there with its result." },

  // Everyone
  { who: ["office", "client", "field", "nd"], q: "How do I change my password?", a: "Press your initials at the top right and open Account." },
  { who: TECH, at: "/account", q: "How do I change my password?", a: "Press Account at the bottom of the screen." },
];

const pathOf = (href: string) => href.split("?")[0];

/** The kind of person, read from their menu. */
export function audienceOf(hrefs: readonly string[] | "tech"): Audience {
  if (hrefs === "tech") return "tech";
  if (hrefs.includes("/ds/ask")) return "client";
  const paths = hrefs.map(pathOf);
  if (paths.length > 0 && paths.every((h) => h === "/nd/chat" || h === "/nd/entries")) return "nd";
  if (paths.length > 0 && paths.every((h) => h === "/ds/field" || h === "/ds/visit")) return "field";
  return "office";
}

/** The questions for this person, those about the open screen first. */
export function faqsFor(hrefs: readonly string[] | "tech", pathname: string): Faq[] {
  const who = audienceOf(hrefs);
  const open = new Set(hrefs === "tech" ? [] : hrefs.flatMap((h) => [h, pathOf(h)]));
  const here = (f: Faq) => !!f.at && (pathname === f.at || pathname.startsWith(`${f.at}/`));
  return FAQS.filter((f) => f.who.includes(who) && (f.needs ?? []).every((n) => open.has(n))).sort((a, b) => Number(here(b)) - Number(here(a)));
}
