import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { JobPlaces } from "./job-places";
import { Button } from "@/components/ui/button";
import { dbFor, requirePagePermission, requireRole, requireUser } from "@/lib/auth";
import { dayRangeUtc, formatIn, todayIn } from "@/lib/tz";
import { companiesService } from "@/modules/companies";
import { jobStops } from "@/modules/field";

export const metadata: Metadata = { title: "Job locations" };

const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** One day: where each technician was when they started and ended each job. */
export default async function JobLocationsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = await requireUser();
  requireRole(user, ["ADMIN", "DISPATCHER"]);
  requirePagePermission(user, "/live-map");
  const db = dbFor(user);
  const tz = (await companiesService.getSettings(db, user)).timeZone;
  const today = todayIn(tz);
  const asked = (await searchParams).date ?? "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today;
  const { start, end } = dayRangeUtc(date, tz);
  const stops = await jobStops(db, user, start, end);
  const clock = (iso?: string) => (iso ? formatIn(new Date(iso), tz, "HH:mm") : "");

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Job locations</h1>
          <p className="text-muted-foreground text-sm">Where each technician was when they started and ended a job.</p>
        </div>
        <div className="flex items-center gap-1">
          <Button asChild variant="outline" size="icon" aria-label="Day before">
            <Link href={`/live-map/jobs?date=${shift(date, -1)}`}>
              <ChevronLeft />
            </Link>
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">
            {date === today ? "Today" : formatIn(new Date(`${date}T12:00:00Z`), "UTC", "EEE, d MMM yyyy")}
          </span>
          {date < today && (
            <Button asChild variant="outline" size="icon" aria-label="Day after">
              <Link href={`/live-map/jobs?date=${shift(date, 1)}`}>
                <ChevronRight />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <JobPlaces key={date} stops={stops.map((s) => ({ ...s, startTime: clock(s.start?.at), endTime: clock(s.end?.at) }))} />
    </div>
  );
}
