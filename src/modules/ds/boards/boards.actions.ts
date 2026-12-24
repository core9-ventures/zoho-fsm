"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { boardsService } from "./boards.service";

const done = <T>(r: T) => {
  revalidatePath("/ds/dashboard", "layout");
  return r;
};

const widgetSchema = z.object({
  id: z.string().max(40),
  title: z.string().max(120).optional(),
  src: z.string().max(60),
  viz: z.enum(["kpi", "bar", "column", "line", "donut", "table", "pivot"]),
  dim: z.string().max(60).optional(),
  dim2: z.string().max(60).optional(),
  grain: z.enum(["day", "week", "month", "quarter", "year"]).optional(),
  agg: z.enum(["count", "distinct", "sum", "avg", "min", "max"]).optional(),
  mf: z.string().max(60).optional(),
  filters: z
    .array(z.object({ f: z.string().max(60), op: z.string().max(10), v: z.string().max(200).optional() }))
    .max(10)
    .optional(),
  period: z.string().max(10).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  sort: z.enum(["auto", "desc", "asc", "label"]).optional(),
  top: z.number().int().min(0).max(50).optional(),
  w: z.number().int().min(3).max(12).optional(),
});

export async function createBoardAction(name: string, shared: boolean) {
  return done(
    await runAction(
      { input: z.object({ name: z.string().trim().min(1).max(60), shared: z.boolean() }) },
      { name, shared },
      async ({ db, user, input }) => {
        const b = await boardsService.create(db, user, input.name, input.shared);
        return { code: b.code };
      },
    ),
  );
}

export async function renameBoardAction(code: string, name: string) {
  return done(
    await runAction(
      { input: z.object({ code: z.string(), name: z.string().trim().min(1).max(60) }) },
      { code, name },
      ({ db, user, input }) => boardsService.rename(db, user, input.code, input.name),
    ),
  );
}

export async function deleteBoardAction(code: string) {
  return done(
    await runAction({ input: z.string() }, code, ({ db, user, input }) => boardsService.remove(db, user, input)),
  );
}

export async function saveWidgetsAction(code: string, widgets: z.infer<typeof widgetSchema>[]) {
  return done(
    await runAction(
      { input: z.object({ code: z.string(), widgets: z.array(widgetSchema).max(40) }) },
      { code, widgets },
      ({ db, user, input }) => boardsService.setWidgets(db, user, input.code, input.widgets),
    ),
  );
}

export async function uploadDatasetAction(form: FormData) {
  const file = form.get("file");
  return done(
    await runAction({ input: z.instanceof(File) }, file, async ({ db, user, input }) => {
      const d = await boardsService.uploadDataset(db, user, input);
      return { id: d.id, name: d.name, rows: d.rowCount };
    }),
  );
}

export async function deleteDatasetAction(id: string) {
  return done(
    await runAction({ input: z.string().max(40) }, id, ({ db, user, input }) =>
      boardsService.removeDataset(db, user, input),
    ),
  );
}
