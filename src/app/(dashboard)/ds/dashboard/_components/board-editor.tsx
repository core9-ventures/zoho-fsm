"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Widget } from "@/modules/ds/boards/builder";
import {
  createBoardAction,
  deleteBoardAction,
  saveWidgetsAction,
  uploadDatasetAction,
} from "@/modules/ds/boards/boards.actions";

export type { SourceSchema } from "./widget-dialog";

export function RemoveWidget({ code, widgets, id }: { code: string; widgets: Widget[]; id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label="Remove widget"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await saveWidgetsAction(code, widgets.filter((x) => x.id !== id) as never);
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      <Trash2 className="size-4" />
    </Button>
  );
}

export function NewScreen({ canShare }: { canShare: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus /> New screen
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New screen</DialogTitle>
        </DialogHeader>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Screen name" />
        {canShare && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with everyone
            on this client
          </label>
        )}
        <DialogFooter>
          <Button
            disabled={pending || !name.trim()}
            onClick={() =>
              start(async () => {
                const res = await createBoardAction(name, shared);
                if (!res.ok) toast.error(res.error);
                else router.push(`/ds/dashboard/screens/${res.data.code}`);
              })
            }
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteScreen({ code }: { code: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (!confirm("Delete this screen?")) return;
          const res = await deleteBoardAction(code);
          if (!res.ok) toast.error(res.error);
          else router.push("/ds/dashboard");
        })
      }
    >
      Delete screen
    </Button>
  );
}

export function UploadDataset() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="hover:bg-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm">
      <Upload className="size-4" /> {pending ? "Uploading…" : "Upload Excel / CSV"}
      <input
        type="file"
        accept=".xlsx,.csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const fd = new FormData();
          fd.set("file", f);
          start(async () => {
            const res = await uploadDatasetAction(fd);
            if (!res.ok) toast.error(res.error);
            else toast.success(`${res.data.name}: ${res.data.rows} rows, now a data source`);
            router.refresh();
          });
        }}
      />
    </label>
  );
}
