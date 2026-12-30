import type { Scene } from "./training";

const see = (text: string, title: string, say: string): Scene => ({ find: { text }, title, text: say });
const look = (css: string, title: string, say: string): Scene => ({ find: { css }, title, text: say });
const rows = "main table tbody tr";

/** The training of a client's own people, in place of the office's captions for the same screens (lib/training.ts). */
export const CLIENT_SCENES: Record<string, Scene[]> = {
  "/home": [
    see("Ask for a visit", "Need something?", "Press this at any time to ask Core9 for a visit."),
    look("main [data-slot=card]", "What we need from you", "Press a line to see the vehicles. Often we only need them to be available for a visit."),
  ],
  "/ds/dashboard": [
    look("main .num-strip", "Your fleet in numbers", "Point at a number to read what it means. Press it to see the vehicles behind it."),
    see("Current fleet by transporter", "By transporter", "How many of your vehicles each transporter runs."),
    see("Tampering by component", "Tampering", "Which part of the device is disturbed most. You can raise this with your drivers."),
  ],
  "/ds/fleet": [
    look("main .num-strip", "Your vehicles", "Press a number to see only those vehicles."),
    look('main [aria-label="Sections"]', "Three ways to look", "By vehicle, by transporter or by region."),
    look(rows, "One vehicle per line", "The labels show if a device is fitted and if the service of this quarter is done. Point at one to read more."),
  ],
  "/ds/devices": [look("main .num-strip", "Your devices", "How many are on vehicles, in store and in repair."), look(rows, "One device per line", "Open one to see on which vehicle it is, and where it was before.")],
  "/ds/inventory": [
    see("Stock dashboard", "Store and repair", "Which devices are ready, and which are being repaired by Core9."),
    see("Transaction log", "Every movement", "When a device went to a vehicle, to the store or to repair."),
  ],
  "/ds/field": [
    see("Still to service this quarter", "Vehicles still to do", "These need their service before the quarter ends."),
    see("My visits missing", "Finish these", "A visit without its delivery paper or pictures is not complete."),
  ],
  "/ds/service": [
    look("main .num-strip", "This quarter", "How many of your vehicles had their service, and how many are still due."),
    see("Quarterly cycle", "Vehicle by vehicle", "The date of the last service and the last day for the next one. Keep vehicles that are due available."),
    see("Tampering cases", "Tampering cases", "Vehicles where someone disturbed the device. Please check these with your transporter."),
  ],
  "/ds/installation": [look("main .num-strip", "Installations", "Devices fitted this month, and vehicles that still wait for one."), look(rows, "One record per line", "Open one to see what was done, with pictures.")],
  "/ds/pictures": [look("main input, main select", "Find a picture", "Type a vehicle number to see the pictures of its visits.")],
  "/ds/reports": [see("Excel", "Take it with you", "Download a report as Excel, CSV or PDF, for example for a meeting."), see("Service compliance", "Was every vehicle serviced?", "Shows which vehicles got their service in time.")],
  "/ds/activity": [see("Audit trail", "Who changed what", "Every change to your data, with the person and the time.")],
};

/** What a screen is for, said to a client. */
export const CLIENT_SCREENS: Record<string, string> = {
  "/home": "What we need from you today. If nothing is listed, everything is in order.",
  "/ds/dashboard": "The key figures of your fleet: devices, services and tampering.",
  "/ds/fleet": "All your vehicles, with their device and their service status. Open one to see its whole history.",
  "/ds/devices": "The devices on your vehicles and in store.",
  "/ds/inventory": "Your devices in store and in repair, and how they moved.",
  "/ds/service": "The quarterly service of your vehicles: done, still due and missed.",
  "/ds/installation": "Devices we fitted, swapped or took out for you, and vehicles still waiting.",
  "/ds/pictures": "Pictures from every visit to your vehicles.",
  "/ds/reports": "Reports about your fleet, ready to download.",
  "/ds/activity": "Who changed something in your data, and when.",
};
