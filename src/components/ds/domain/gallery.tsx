import { toDsKind } from "@/modules/ds/records/records.kind";

/** Uploaded pictures as thumbnails; old photo links (OneDrive folders, image URLs) as link tiles. */
export function Gallery({
  files,
  links,
}: {
  files: { id: string; fileName: string; kind: string; category: string | null }[];
  links: [string, string][];
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f) =>
        // FSM stores PHOTO / VIDEO / DOCUMENT; ds-job's words are image / video / doc: both are accepted.
        toDsKind(f.kind) === "image" ? (
          <a
            key={f.id}
            href={`/api/v1/attachments/${f.id}?inline=1`}
            target="_blank"
            rel="noopener noreferrer"
            title={f.category ?? f.fileName}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- private file route, not a static asset */}
            <img
              src={`/api/v1/attachments/${f.id}?inline=1&thumb=1`}
              alt={f.category ?? f.fileName}
              className="size-24 rounded-md border object-cover"
              loading="lazy"
            />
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
            {f.category ?? f.fileName}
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
