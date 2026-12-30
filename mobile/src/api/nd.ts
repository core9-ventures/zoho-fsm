import type { PagedResult } from "@/lib/pagination";
import type {
  NdCheck,
  NdEntryDto,
  NdFile,
  NdMessageDto,
  NdMessageInfo,
  NdMessageState,
  NdTestStatus,
} from "@/modules/nd/nd.schema";
import type { NdSite, NdVehicle } from "@/modules/nd/nd.source";
import { http, request } from "./http";

// The shapes are the server's own types, so the screens and the server cannot drift apart.
export type { NdCheck, NdEntryDto, NdFile, NdMessageDto, NdMessageInfo, NdMessageState, NdSite, NdTestStatus, NdVehicle };

export type NdOptions = {
  sites: NdSite[];
  vehicles: NdVehicle[];
  /** Plants and vehicles come from DriveSense (false: the sample data). */
  live: boolean;
  /** DriveSense could not be reached: the lists are empty. */
  error: string | null;
  /** Chat messages of the last 24 hours, per plant code. */
  counts: Record<string, number>;
  timeZone: string;
  isGate: boolean;
  isAdmin: boolean;
  /** May delete other people's messages. */
  canDelete?: boolean;
};

export type NdChatPage = { messages: NdMessageDto[]; state: NdMessageState[]; bot: { label: string } | null };

export const ND_STATUS_LABEL: Record<NdTestStatus, string> = {
  WAITING: "Waiting",
  OK: "OK",
  NOT_OK: "Not OK",
  ESCALATED: "Escalated",
};

export const ND_FILE_LABEL: Record<string, string> = {
  BILTY: "Bilty photo",
  OTHER: "Second file",
  IVEHICLE: "iVehicle screenshot",
};

/** How long after sending a user may still delete their own message (the server's rule; Admin any time). */
export const ND_DELETE_MINUTES = 60;

export const ndApi = {
  options: () => http.get<NdOptions>("/nd/options"),

  messages: (site: string, after?: string) => http.get<NdChatPage>("/nd/messages", { site, after }),
  /** A text, and/or one file (photo, voice note, video or PDF). */
  send: (input: { site: string; body: string; replyToId?: string; file?: File | null }) => {
    const form = new FormData();
    form.set("site", input.site);
    form.set("body", input.body);
    if (input.replyToId) form.set("replyToId", input.replyToId);
    if (input.file) form.set("file", input.file, input.file.name || "file");
    return http.upload<{ id: string }>("/nd/messages", form);
  },
  markRead: (site: string, ids: string[]) => http.post<{ marked: number }>("/nd/messages/read", { site, ids }),
  info: (id: string) => http.get<NdMessageInfo>(`/nd/messages/${id}`),
  remove: (id: string) => http.delete<{ id: string }>(`/nd/messages/${id}`),

  entries: (q: { page: number; pageSize: number; search?: string; [k: string]: string | number | undefined }) =>
    http.get<PagedResult<NdEntryDto>>("/nd/entries", q),
  entry: (id: string) => http.get<NdEntryDto>(`/nd/entries/${id}`),
  /** Saves the entry and starts the vehicle test. */
  createEntry: (input: { site: string; vehicleNo: string; note: string; bilty: File; other?: File | null }) => {
    const form = new FormData();
    form.set("site", input.site);
    form.set("vehicleNo", input.vehicleNo);
    form.set("note", input.note);
    form.set("bilty", input.bilty, input.bilty.name || "bilty.jpg");
    if (input.other) form.set("other", input.other, input.other.name || "file");
    return http.upload<NdEntryDto>("/nd/entries", form);
  },
  retest: (id: string) => request<{ id: string; status: NdTestStatus }>("POST", `/nd/entries/${id}/retest`, { timeoutMs: 120_000 }),
};
