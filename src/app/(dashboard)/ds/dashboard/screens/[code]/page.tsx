import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeleteScreen, RemoveWidget, UploadDataset } from "@/app/(dashboard)/ds/dashboard/_components/board-editor";
import {
  DatasetList,
  MoveWidget,
  RenameScreen,
  WidgetDialog,
  type SourceSchema,
} from "@/app/(dashboard)/ds/dashboard/_components/widget-dialog";
import { ScreenTabs } from "@/app/(dashboard)/ds/dashboard/_components/screen-tabs";
import { PageHeader } from "@/components/ds/domain/widgets";
import { WidgetView } from "@/app/(dashboard)/ds/dashboard/_components/widget-view";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { canWrite } from "@/lib/ds/permissions";
import { cn } from "@/lib/ds/utils";
import { builderSources, computeWidget, listBoards, type Widget } from "@/modules/ds/boards";

export const metadata: Metadata = { title: "Screen" };

const SPAN: Record<number, string> = {
  3: "lg:col-span-3",
  4: "lg:col-span-4",
  6: "lg:col-span-6",
  8: "lg:col-span-8",
  12: "lg:col-span-12",
};

/** A custom screen built from widgets (legacy builder.js). */
export default async function ScreenPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await requireUser();
  const db = dbFor(user);
  const boards = await listBoards(db, user);
  const b = boards.find((x) => x.code === code);
  if (!b) notFound();
  const editable = b.ownerId === null ? canWrite(user) : b.ownerId === user.id;
  const { sources, today } = await builderSources(user);
  const widgets = (b.widgets ?? []) as unknown as Widget[];
  const hidden = new Set(user.hiddenWidgets);
  const schema: SourceSchema = Object.fromEntries(
    Object.entries(sources).map(([k, s]) => [
      k,
      {
        label: s.label,
        dateField: s.dateField,
        fields: Object.values(s.fields).map((f) => ({ k: f.k, l: f.l, t: f.t })),
      },
    ]),
  );
  const files = editable
    ? (
        await db.dataset.findMany({ select: { id: true, name: true, rowCount: true }, orderBy: { createdAt: "asc" } })
      ).map((d) => ({ id: d.id, name: d.name, rows: d.rowCount }))
    : [];

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={b.ownerId ? "My screen" : "Shared screen"}
        title={b.name}
        actions={
          editable ? (
            <>
              <UploadDataset />
              <DatasetList files={files} />
              <WidgetDialog code={b.code} widgets={widgets} schema={schema} />
              <RenameScreen code={b.code} name={b.name} />
              <DeleteScreen code={b.code} />
            </>
          ) : undefined
        }
      />
      <ScreenTabs boards={boards} current={b.code} canShare={canWrite(user)} />
      {widgets.length ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {widgets
            .filter((w) => !hidden.has(w.id))
            .map((w) => (
              <div key={w.id} className={cn(SPAN[w.w ?? 6] ?? "lg:col-span-6")}>
                <WidgetView
                  r={computeWidget(w, sources, today)}
                  drill={`/ds/dashboard/screens/${encodeURIComponent(b.code)}/drill?w=${encodeURIComponent(w.id)}`}
                  actions={
                    editable ? (
                      <>
                        <MoveWidget code={b.code} widgets={widgets} id={w.id} d={-1} />
                        <MoveWidget code={b.code} widgets={widgets} id={w.id} d={1} />
                        <WidgetDialog code={b.code} widgets={widgets} schema={schema} initial={w} />
                        <RemoveWidget code={b.code} widgets={widgets} id={w.id} />
                      </>
                    ) : undefined
                  }
                />
              </div>
            ))}
        </div>
      ) : (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          This screen is empty.{" "}
          {editable ? "Add a widget: pick the data, how to show it, and how to group and count it." : ""}
        </p>
      )}
    </div>
  );
}
