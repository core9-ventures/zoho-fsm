"use client";

import { SlotListCard, type EvidenceApi } from "@/components/domain/evidence-section";
import { PhotoChangeButton } from "@/components/domain/photo-change-button";
import type { ChangeStates } from "@/modules/photo-changes/photo-changes.schema";
import { INSTALLATION_VIDEO_SECONDS, installationParts } from "@/modules/installations/installations.schema";
import type { MediaDto } from "@/modules/work-orders/work-orders.schema";

/** Nothing is uploaded or removed directly here, so the photo area never calls this. */
const readOnlyApi: EvidenceApi = {
  uploadUrl: "",
  deleteFile: async () => ({ ok: false, error: "This record can only be changed by the office." }),
  setTempSensor: async () => ({ ok: false, error: "This record can only be changed by the office." }),
  addIssue: async () => ({ ok: false, error: "Not available." }),
  updateIssue: async () => ({ ok: false, error: "Not available." }),
  deleteIssue: async () => ({ ok: false, error: "Not available." }),
};

/** The photos of one finished installation. Edit on a picture sends a new one to an admin. */
export function ReadOnlyPhotos({ kind, files, photos, changes }: { kind: string; files: MediaDto[]; photos: MediaDto[]; changes: ChangeStates }) {
  return (
    <SlotListCard
      files={files}
      parts={installationParts(kind)}
      video={{ label: "Device", maxSeconds: INSTALLATION_VIDEO_SECONDS }}
      api={{ ...readOnlyApi, onPicture: ({ id, label }) => <PhotoChangeButton id={id} label={label} state={changes[id]} /> }}
      closed
      meId=""
      canDeleteAny={false}
      otherPhotos={photos.map((p) => ({ id: p.id, fileName: p.fileName, authorId: p.authorId, slot: p.slot }))}
      title="Installation photos"
    />
  );
}
