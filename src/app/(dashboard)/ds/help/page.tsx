import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PageHeader } from "@/components/ds/domain/widgets";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/ds/auth";
import { supportStaff } from "@/lib/ds/role-titles";
import { VIEW_COOKIE, viewProfile } from "@/lib/ds/roles";

export const metadata: Metadata = { title: "Help" };

type Guide = { key: string; title: string; who: string; steps: string[] };

const GUIDES: Guide[] = [
  {
    key: "field",
    title: "Field team",
    who: "Technicians and field coordinators",
    steps: [
      "Open My work. It lists the vehicles still to service this quarter, your visits that miss a challan or photos, and your drafts.",
      "Tap Log a visit, pick the vehicle (type the plate), then what you did: Service, Installation, Device replacement or Device removal.",
      "Fill in the short form. Hardware checks start as OK: change only the parts that are not OK.",
      "Take the three photos: Before, After and the delivery challan. Hold the phone upright; the portal straightens the picture.",
      "Submit and lock. If the signal is weak the visit stays as a draft on the phone and is sent when the signal returns.",
      "A yellow note (for example “already serviced this quarter”) is a warning, not an error. The visit is saved as an extra visit.",
    ],
  },
  {
    key: "support",
    title: "Support and Control Tower",
    who: "People who follow up tampering cases and check vehicles",
    steps: [
      "Service › Tampering cases lists every reported case. A case closes when a visit is submitted on or after the report date.",
      "Fleet shows every vehicle with where it is, its service status and its device. Use the search box at the top for a plate or a device serial.",
      "Green means done this quarter, amber means still to do, red means missed last quarter.",
      "Zoho tickets arrive on their own every few minutes; only the plate, dates and status are shown, never the ticket text.",
    ],
  },
  {
    key: "admin",
    title: "Admins",
    who: "Core9 admins and client managers",
    steps: [
      "Your account menu (top right) can show the technician view: the short menu technicians work with. Press Office view at the top to come back.",
      "The Dashboard has six numbers. Each one says under it how it is counted; tap it to open the list behind it.",
      "Use the period picker (this quarter, last quarter, a month or a date range) on Service, Installation and Tampering.",
      "Invoicing is the billing pack: pick the quarter, check the vehicle list, upload any missing challan, then download the challans as one PDF and the vehicle list as Excel. “Mark as billed” is optional.",
      "Users: add a person with their name, username, mobile, DriveSense role and the companies and transporters they may see. A new person gets a temporary password, shown once.",
      "Admin holds the Zoho and Job Tracker connections, the staff names list, layout and backups.",
    ],
  },
];

export default async function HelpPage() {
  const user = await requireUser();
  const profile = viewProfile(user.role, (await cookies()).get(VIEW_COOKIE)?.value);
  const mine = supportStaff(user.roleTitle) ? "support" : profile === "admin" ? "admin" : "field";
  const ordered = [...GUIDES].sort((a, b) => (a.key === mine ? -1 : b.key === mine ? 1 : 0));
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Help" note="A short guide for each kind of person. Yours is first." />
      {ordered.map((g) => (
        <Card key={g.key} className={g.key === mine ? "border-primary/40" : ""}>
          <CardHeader>
            <CardTitle>
              {g.title}
              {g.key === mine && <span className="text-primary ml-2 text-xs font-normal">your guide</span>}
            </CardTitle>
            <p className="text-muted-foreground text-sm">{g.who}</p>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              {g.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
