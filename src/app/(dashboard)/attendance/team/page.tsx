import type { Metadata } from "next";
import { CheckSwitch } from "./check-switch";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { formatDay } from "@/lib/format";
import { attendanceService } from "@/modules/attendance";

export const metadata: Metadata = { title: "Location check" };

/** Every technician: their places, and whether they must be there to start. */
export default async function LocationCheckPage() {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/attendance");
  const team = await attendanceService.team(dbFor(user), user);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Location check</h1>
        <p className="text-muted-foreground max-w-2xl text-sm">
          On: the technician can start only at their work places and jobs. Switch it off when somebody works at another place. Their picture and location are still saved.
        </p>
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Technician</TableHead>
              <TableHead>Work places</TableHead>
              <TableHead>Location check</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {team.length === 0 && (
              <TableRow>
                <TableCell colSpan={3} className="text-muted-foreground py-10 text-center">
                  No technicians yet.
                </TableCell>
              </TableRow>
            )}
            {team.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="font-medium">{t.name}</TableCell>
                <TableCell className="text-muted-foreground text-sm whitespace-normal">{t.places.join(", ") || "None, only their jobs"}</TableCell>
                <TableCell className="whitespace-normal">
                  <div className="flex items-center gap-3">
                    <CheckSwitch id={t.id} name={t.name} off={t.off} />
                    <div className="text-xs">
                      <p className={t.off ? "font-medium text-amber-600" : "text-muted-foreground"}>{t.off ? (t.until ? `Off until ${formatDay(t.until)}` : "Off") : "On"}</p>
                      {t.off && (
                        <p className="text-muted-foreground">
                          {t.reason}
                          {t.setBy && ` (${t.setBy})`}
                        </p>
                      )}
                    </div>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
