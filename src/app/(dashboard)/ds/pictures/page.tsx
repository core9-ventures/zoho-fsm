import type { Metadata } from "next";
import { Search } from "lucide-react";
import { Pagination } from "@/components/data-table/pagination";
import { Chips, facet, norm, pageOf, sp, type SP } from "@/components/ds/domain/list-tools";
import { PageHeader } from "@/components/ds/domain/widgets";
import { NativeSelect } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireUser } from "@/lib/ds/auth";
import { can, canWriteRecords } from "@/lib/ds/permissions";
import { loadFleet } from "@/modules/ds/fleet";
import { EV_CATS } from "@/modules/ds/fleet/derive";
import { picturesService } from "@/modules/ds/pictures/pictures.service";
import { canUploadOldPictures } from "@/modules/ds/pictures/old-pictures.service";
import { DropPictures } from "@/components/ds/domain/drop-pictures";
import { PictureCard } from "./_components/picture-card";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Pictures" };

const PATH = "/ds/pictures";
const NO_LABEL = "none";

/** Every picture of the client's visits, old portal included: find one by vehicle or label, turn it, label it. */
export default async function PicturesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  const fleet = await loadFleet(user);
  const pictures = await picturesService.all(user, fleet);
  const mayAdd = canUploadOldPictures(user);

  const q = norm(sp(params, "q"));
  const visit = sp(params, "visit");
  const label = sp(params, "label");
  const show = sp(params, "show");
  const found = pictures.filter(
    (p) =>
      (!visit || p.visit.code === visit) &&
      (!q || norm(p.visit.plate).includes(q) || norm(p.visit.transporter).includes(q)) &&
      (!label || (label === NO_LABEL ? !p.category : p.category === label)),
  );
  const shows: Record<string, (p: (typeof found)[number]) => boolean> = {
    "": () => true,
    old: (p) => p.old,
    folder: (p) => p.folder,
    new: (p) => !p.old && !p.folder,
    broken: (p) => p.state !== "ok",
  };
  const rows = found.filter(shows[show] ?? shows[""]);
  const { items, page, pageSize, total } = pageOf(rows, params, 40);
  const labels = Object.keys(facet(pictures, (p) => p.category))
    .filter((l) => l && !EV_CATS.includes(l))
    .sort();
  const canEdit = can(user, "pics") && canWriteRecords(user);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Photo library"
        note="Every picture of the visits, and the pictures added to each vehicle. Photos are turned upright by themselves; use the turn buttons for one that is still on its side."
      />

      {mayAdd && (
        <DropPictures labels={EV_CATS} vehicles={Object.values(fleet.vmap).filter((v) => fleet.vOk(v.id)).map((v) => ({ id: v.id, plate: v.plate }))} />
      )}
      <ScreenWidgets />
      <form className="flex flex-wrap items-center gap-2" action={PATH}>
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            name="q"
            defaultValue={sp(params, "q")}
            placeholder="Plate or transporter"
            aria-label="Plate or transporter"
            className="w-60 pl-8"
          />
        </div>
        <NativeSelect name="label" defaultValue={label} aria-label="Label" className="w-48">
          <option value="">Every label</option>
          <option value={NO_LABEL}>No label yet</option>
          {[...EV_CATS, ...labels].map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </NativeSelect>
        {show && <input type="hidden" name="show" value={show} />}
        <Button type="submit" variant="outline">
          Show
        </Button>
        {(q || label || visit) && (
          <Button variant="ghost" asChild>
            <a href={PATH}>Clear</a>
          </Button>
        )}
      </form>
      <Chips
        path={PATH}
        params={params}
        param="show"
        options={[
          { value: "", label: "All", count: found.length },
          { value: "old", label: "From the old portal", count: found.filter(shows.old).length },
          { value: "folder", label: "Added to vehicles", count: found.filter(shows.folder).length },
          { value: "new", label: "Made in this app", count: found.filter(shows.new).length },
          { value: "broken", label: "Cannot be shown", count: found.filter(shows.broken).length },
        ]}
      />
      {items.length ? (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {items.map((p) => (
              <PictureCard key={p.id} picture={p} labels={EV_CATS} canEdit={canEdit} canRemove={mayAdd} />
            ))}
          </ul>
          <Pagination page={page} pageSize={pageSize} totalCount={total} basePath={PATH} searchParams={params} />
        </>
      ) : (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          {pictures.length ? "No picture matches. Clear the filters to see all of them." : "No pictures yet."}
        </p>
      )}
    </div>
  );
}
