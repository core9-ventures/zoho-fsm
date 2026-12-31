import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";

/** Scheduled emails: when one is due, with no database or network so it can be tested on its own. */

/** ISO days: Monday is 1. */
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const MAX_RECIPIENTS = 50;
/** An email that certainly did not go out is tried this many times on its day, a few minutes apart. */
export const MAX_TRIES = 3;

export const splitAddresses = (s: string) => [...new Set(s.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];

export const reportEmailSchema = z.object({
  id: z.string().max(40).optional(),
  customerId: z.string().min(1, "Choose a client.").max(40),
  recipients: z
    .string()
    .max(5000)
    .transform(splitAddresses)
    .superRefine((list, ctx) => {
      if (!list.length) ctx.addIssue({ code: "custom", message: "Enter at least one email address." });
      if (list.length > MAX_RECIPIENTS) ctx.addIssue({ code: "custom", message: `At most ${MAX_RECIPIENTS} people per email.` });
      const wrong = list.filter((a) => !z.string().email().safeParse(a).success);
      if (wrong.length) ctx.addIssue({ code: "custom", message: `Not an email address: ${wrong.slice(0, 3).join(", ")}` });
    }),
  days: z
    .array(z.number().int().min(1).max(7))
    .min(1, "Choose at least one day.")
    .transform((d) => [...new Set(d)].sort()),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time."),
  withFile: z.boolean(),
  isActive: z.boolean(),
});
export type ReportEmailInput = z.output<typeof reportEmailSchema>;

/** Day, weekday and time on the company's clock. */
export function localNow(timeZone: string, now = new Date()) {
  const [day, weekday, time] = formatInTimeZone(now, timeZone, "yyyy-MM-dd i HH:mm").split(" ");
  return { day, weekday: Number(weekday), time };
}

export type Schedule = { days: number[]; time: string; isActive: boolean; sentOn: string | null };
export const isDue = (s: Schedule, at: ReturnType<typeof localNow>) =>
  s.isActive && s.days.includes(at.weekday) && at.time >= s.time && s.sentOn !== at.day;

/** A schedule saved after its time starts on its next day, so saving never sends anything by surprise. */
export const alreadyPast = (s: Pick<Schedule, "days" | "time">, at: ReturnType<typeof localNow>) => s.days.includes(at.weekday) && at.time >= s.time;

export const daysLabel = (days: number[]) =>
  days.length === 7 ? "Every day" : days.join() === "1,2,3,4,5" ? "Monday to Friday" : days.map((d) => DAYS[d - 1]).join(", ");
