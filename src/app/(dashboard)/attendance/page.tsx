import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import { DayBoard } from "./day-board";
import { ExportButton } from "@/components/domain/excel-import";
import { ScreenWidgets } from "@/components/overview/screen-widgets";
import { Button } from "@/components/ui/button";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { formatIn, todayIn } from "@/lib/tz";
import { attendanceService, daySchema } from "@/modules/attendance";
import { companiesService } from "@/modules/companies";

export const metadata: Metadata = { title: "Attendance" };

const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** One day: who worked where, their pictures and hours, and who has not started. */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/attendance");
  const db = dbFor(user);
  const today = todayIn((await companiesService.getSettings(db, user)).timeZone);
  const asked = daySchema.safeParse((await searchParams).date);
  const date = asked.success && asked.data < today ? asked.data : today;
  const { entries, missing } = await attendanceService.day(db, user, date);

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Attendance</h1>
          <p className="text-muted-foreground text-sm">Who worked where, with the picture and location they sent.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button asChild variant="outline" size="icon" aria-label="Day before">
              <Link href={`/attendance?date=${shift(date, -1)}`}>
                <ChevronLeft />
              </Link>
            </Button>
            <span className="min-w-36 text-center text-sm font-medium">{date === today ? "Today" : formatIn(new Date(`${date}T12:00:00Z`), "UTC", "EEE, d MMM yyyy")}</span>
            {date < today && (
              <Button asChild variant="outline" size="icon" aria-label="Day after">
                <Link href={`/attendance?date=${shift(date, 1)}`}>
                  <ChevronRight />
                </Link>
              </Button>
            )}
          </div>
          <ExportButton exportUrl="/api/v1/attendance/export" extra={{ from: date, to: date }} />
          <Button asChild variant="outline">
            <a href={`/api/v1/attendance/export?from=${date.slice(0, 7)}-01&to=${date}`} download>
              <FileDown /> Whole month
            </a>
          </Button>
        </div>
      </div>
      <DayBoard key={date} date={date} entries={entries} missing={missing} past={date < today} />
      <ScreenWidgets />
    </div>
  );
}
