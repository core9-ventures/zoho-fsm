import { toDsKind } from "@/modules/ds/records/records.kind";
import { pictureLabel } from "@/modules/ds/records/visit-photos";

/** Changes when a picture is turned, so the browser does not show its old copy. */
const version = (f: { updatedAt?: Date }) => (f.updatedAt ? `&v=${f.updatedAt.getTime()}` : "");

/** Uploaded pictures as thumbnails (the whole photo, never cropped); old photo links (OneDrive folders, image URLs) as link tiles. */
export function Gallery({
  files,
  links,
}: {
  files: { id: string; fileName: string; kind: string; category: string | null; slot?: string | null; updatedAt?: Date }[];
  links: [string, string][];
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f) =>
        // FSM stores PHOTO / VIDEO / DOCUMENT; ds-job's words are image / video / doc: both are accepted.
        toDsKind(f.kind) === "image" ? (
          <a
            key={f.id}
            href={`/api/v1/attachments/${f.id}?inline=1${version(f)}`}
            target="_blank"
            rel="noopener noreferrer"
            title={f.fileName}
            className="w-24"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- private file route, not a static asset */}
            <img
              src={`/api/v1/attachments/${f.id}?inline=1&thumb=1${version(f)}`}
              alt={pictureLabel(f.category, f.slot) ?? f.fileName}
              className="bg-muted size-24 rounded-md border object-contain"
              loading="lazy"
            />
            <span className="text-muted-foreground mt-1 block text-xs">{pictureLabel(f.category, f.slot) ?? "No label"}</span>
          </a>
        ) : (
          <a
            key={f.id}
            href={`/api/v1/attachments/${f.id}?inline=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:bg-accent flex size-24 items-center justify-center rounded-md border p-2 text-center text-xs"
          >
            {toDsKind(f.kind) === "video" ? "▶ " : "📄 "}
            {pictureLabel(f.category, f.slot) ?? f.fileName}
          </a>
        ),
      )}
      {links.map(([label, url]) => (
        <a
          key={label}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:bg-accent flex size-24 flex-col items-center justify-center rounded-md border p-2 text-center text-xs"
        >
          🗂<span className="line-clamp-2">{label}</span>
          <span className="text-muted-foreground">Open ↗</span>
        </a>
      ))}
    </div>
  );
}
