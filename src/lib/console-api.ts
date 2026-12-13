import type {
  BriefStateDTO,
  CallsDTO,
  CrewStateDTO,
  HealthDTO,
  InsightsDTO,
  LedgerDTO,
  SuggestResponse,
} from "../../shared/api";
import { apiFetch } from "./api";

function post<T>(path: string, crewToken: string | null, body?: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method: "POST",
    crewToken,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function fetchHealth(): Promise<HealthDTO> {
  return apiFetch<HealthDTO>("/api/health");
}

export function fetchCrewState(crewId: string, crewToken: string): Promise<CrewStateDTO> {
  return apiFetch<CrewStateDTO>(`/api/crews/${crewId}`, { crewToken });
}

export function fetchBriefState(briefId: string, crewToken: string): Promise<BriefStateDTO> {
  return apiFetch<BriefStateDTO>(`/api/briefs/${briefId}`, { crewToken });
}

export function createBrief(
  crewId: string,
  text: string,
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>("/api/briefs", crewToken, { crewId, text });
}

export function runStage(
  briefId: string,
  stage: "split" | "translate" | "verify" | "send",
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(`/api/briefs/${briefId}/stage/${stage}`, crewToken);
}

export function approveLanguage(
  briefId: string,
  languageCode: string,
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(`/api/briefs/${briefId}/approve`, crewToken, { languageCode });
}

export function simulateWorker(
  briefId: string,
  workerId: string,
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(`/api/briefs/${briefId}/simulate`, crewToken, { workerId });
}

export function clarifyPoint(
  deliveryId: string,
  pointId: string,
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(`/api/deliveries/${deliveryId}/clarify`, crewToken, { pointId });
}

export function simulateReanswer(
  deliveryId: string,
  pointId: string,
  crewToken: string,
): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(
    `/api/deliveries/${deliveryId}/simulate-reanswer`,
    crewToken,
    { pointId },
  );
}

export function showRecordedRun(briefId: string, crewToken: string): Promise<BriefStateDTO> {
  return post<BriefStateDTO>(`/api/briefs/${briefId}/recorded`, crewToken);
}

export function fetchLedger(crewId: string, crewToken: string): Promise<LedgerDTO> {
  return apiFetch<LedgerDTO>(`/api/crews/${crewId}/ledger`, { crewToken });
}

export function fetchInsights(crewId: string, crewToken: string): Promise<InsightsDTO> {
  return apiFetch<InsightsDTO>(`/api/crews/${crewId}/insights`, { crewToken });
}

export function suggestPhrasing(
  crewId: string,
  languageCode: string,
  crewToken: string,
): Promise<SuggestResponse> {
  return post<SuggestResponse>(`/api/crews/${crewId}/insights/suggest`, crewToken, {
    languageCode,
  });
}

export function fetchCalls(crewId: string, crewToken: string): Promise<CallsDTO> {
  return apiFetch<CallsDTO>(`/api/crews/${crewId}/calls`, { crewToken });
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
