import { request } from "@/lib/api-client";
import type {
  AnalyzeResponse,
  CreateEventBody,
  CreateHighlightBody,
  CreateShareResponse,
  EventDeleteResponse,
  EventMutationResponse,
  EventRestoreResponse,
  HighlightResponse,
  MatchResponse,
  MatchStatusResponse,
  OkResponse,
  PatchEventBody,
  PatchMatchBody,
  SignedUrlResponse,
} from "@/lib/contracts";

const matchPath = (id: string) => `/api/matches/${encodeURIComponent(id)}`;

export const api = {
  status: (id: string, signal?: AbortSignal) =>
    request<MatchStatusResponse>("GET", `${matchPath(id)}/status`, undefined, signal),
  analyze: (id: string) => request<AnalyzeResponse>("POST", `${matchPath(id)}/analyze`, {}),
  video: (id: string) => request<SignedUrlResponse>("GET", `${matchPath(id)}/video`),
  updateMatch: (id: string, body: PatchMatchBody) => request<MatchResponse>("PATCH", matchPath(id), body),
  deleteMatch: (id: string) => request<OkResponse>("DELETE", matchPath(id)),
  createEvent: (id: string, body: CreateEventBody) =>
    request<EventMutationResponse>("POST", `${matchPath(id)}/events`, body),
  updateEvent: (id: string, eventId: string, body: PatchEventBody) =>
    request<EventMutationResponse>("PATCH", `${matchPath(id)}/events/${encodeURIComponent(eventId)}`, body),
  deleteEvent: (id: string, eventId: string) =>
    request<EventDeleteResponse>("DELETE", `${matchPath(id)}/events/${encodeURIComponent(eventId)}`),
  restoreEvent: (id: string, eventId: string) =>
    request<EventRestoreResponse>("POST", `${matchPath(id)}/events/${encodeURIComponent(eventId)}/restore`, {}),
  createHighlight: (id: string, body: CreateHighlightBody) =>
    request<HighlightResponse>("POST", `${matchPath(id)}/highlights`, body),
  highlightDownload: (highlightId: string) =>
    request<SignedUrlResponse>("GET", `/api/highlights/${encodeURIComponent(highlightId)}/download`),
  createShare: (id: string, includeVideo: boolean) =>
    request<CreateShareResponse>("POST", `${matchPath(id)}/share`, { include_video: includeVideo }),
  revokeShare: (shareId: string) =>
    request<OkResponse>("DELETE", `/api/share/${encodeURIComponent(shareId)}`),
  exportUrl: (id: string) => `${matchPath(id)}/export`,
};
