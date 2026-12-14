import type {
  TranscribeResponse,
  WorkerAnswerRequest,
  WorkerAnswerResponse,
  WorkerLanguageResponse,
  WorkerViewDTO,
} from "../../shared/api";
import { apiFetch } from "./api";

export function fetchWorkerView(token: string): Promise<WorkerViewDTO> {
  return apiFetch<WorkerViewDTO>(`/api/w/${encodeURIComponent(token)}`);
}

export async function chooseWorkerLanguage(
  token: string,
  languageCode: string,
): Promise<WorkerViewDTO> {
  const response = await apiFetch<WorkerLanguageResponse>(
    `/api/w/${encodeURIComponent(token)}/language`,
    {
      method: "POST",
      body: JSON.stringify({ languageCode }),
    },
  );
  return response.worker;
}

export async function submitWorkerAnswers(
  token: string,
  body: WorkerAnswerRequest,
): Promise<WorkerViewDTO> {
  const response = await apiFetch<WorkerAnswerResponse>(
    `/api/w/${encodeURIComponent(token)}/answers`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
  return response.worker;
}

export function transcribeWorkerAudio(
  token: string,
  audioBase64: string,
  mime: string,
): Promise<TranscribeResponse> {
  return apiFetch<TranscribeResponse>(`/api/w/${encodeURIComponent(token)}/transcribe`, {
    method: "POST",
    body: JSON.stringify({ audioBase64, mime }),
  });
}
