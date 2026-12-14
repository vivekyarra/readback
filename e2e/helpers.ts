import type {
  BriefStateDTO,
  CreateCrewResponse,
  HealthDTO,
  WorkerViewDTO,
} from "../shared/api";
import { SEED_BRIEF_TEXT } from "../shared/constants";

export class E2EApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "E2EApiError";
  }
}

export async function api<T>(
  baseURL: string,
  method: string,
  path: string,
  init: { token?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.token) headers["x-crew-token"] = init.token;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${baseURL}${path}`, {
    method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.timeoutMs ?? 90_000),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const payload = body as { error?: { code?: string; message?: string; hint?: string } } | null;
    const detail = payload?.error?.message ?? (typeof body === "string" ? body : response.statusText);
    const hint = payload?.error?.hint ? ` ${payload.error.hint}` : "";
    throw new E2EApiError(`${method} ${path} failed ${response.status}: ${detail}${hint}`);
  }
  return body as T;
}

export async function health(baseURL: string): Promise<HealthDTO> {
  return api<HealthDTO>(baseURL, "GET", "/api/health");
}

export async function createCrew(baseURL: string): Promise<CreateCrewResponse> {
  return api<CreateCrewResponse>(baseURL, "POST", "/api/crews", { body: {} });
}

export async function briefState(baseURL: string, briefId: string, token: string): Promise<BriefStateDTO> {
  return api<BriefStateDTO>(baseURL, "GET", `/api/briefs/${briefId}`, { token });
}

export async function runStage(
  baseURL: string,
  briefId: string,
  token: string,
  stage: "split" | "translate" | "verify" | "send",
): Promise<BriefStateDTO> {
  return api<BriefStateDTO>(baseURL, "POST", `/api/briefs/${briefId}/stage/${stage}`, { token });
}

export async function approveDrift(baseURL: string, state: BriefStateDTO, token: string): Promise<BriefStateDTO> {
  let current = state;
  for (let attempt = 0; attempt < 8 && current.brief.status === "needs_approval"; attempt += 1) {
    const candidate = current.languages.find(
      (language) =>
        language.status === "needs_approval" &&
        language.driftedLabels.length > 0 &&
        !current.approvals.some((approval) => approval.languageCode === language.code),
    );
    if (!candidate) break;
    current = await api<BriefStateDTO>(baseURL, "POST", `/api/briefs/${current.brief.id}/approve`, {
      token,
      body: { languageCode: candidate.code },
    });
  }
  return current;
}

export async function simulateWorker(
  baseURL: string,
  briefId: string,
  workerId: string,
  token: string,
): Promise<BriefStateDTO> {
  return api<BriefStateDTO>(baseURL, "POST", `/api/briefs/${briefId}/simulate`, {
    token,
    body: { workerId },
  });
}

export async function runPipeline(
  baseURL: string,
  options: { text?: string; simulate?: boolean } = {},
): Promise<{ crew: CreateCrewResponse; state: BriefStateDTO }> {
  const crew = await createCrew(baseURL);
  let state: BriefStateDTO;
  if (options.text && options.text !== SEED_BRIEF_TEXT) {
    state = await api<BriefStateDTO>(baseURL, "POST", "/api/briefs", {
      token: crew.crewToken,
      body: { crewId: crew.crewId, text: options.text },
    });
  } else {
    state = await briefState(baseURL, crew.briefId, crew.crewToken);
  }
  const briefId = state.brief.id;
  state = await runStage(baseURL, briefId, crew.crewToken, "split");
  state = await runStage(baseURL, briefId, crew.crewToken, "translate");
  state = await runStage(baseURL, briefId, crew.crewToken, "verify");
  state = await approveDrift(baseURL, state, crew.crewToken);
  state = await runStage(baseURL, briefId, crew.crewToken, "send");

  if (options.simulate !== false) {
    for (const delivery of state.deliveries) {
      if (!delivery.isSimulated || (delivery.status !== "sent" && delivery.status !== "opened")) continue;
      state = await simulateWorker(baseURL, briefId, delivery.workerId, crew.crewToken);
    }
  }
  return { crew, state };
}

export async function answerJudgeWorker(
  baseURL: string,
  state: BriefStateDTO,
  languageCode = "es",
): Promise<WorkerViewDTO> {
  const judge = state.deliveries.find((delivery) => delivery.isJudgeSlot && delivery.accessToken);
  if (!judge?.accessToken) throw new E2EApiError("Judge worker link is missing.");
  const token = encodeURIComponent(judge.accessToken);
  let worker = await api<WorkerViewDTO>(baseURL, "GET", `/api/w/${token}`);
  if (worker.canChooseLanguage) {
    worker = (
      await api<{ worker: WorkerViewDTO }>(baseURL, "POST", `/api/w/${token}/language`, {
        body: { languageCode },
      })
    ).worker;
  }
  const expectedByLabel = new Map(state.points.map((point) => [point.label, point.expectedAnswer]));
  const answers = worker.points
    .filter((point) => !point.answered)
    .map((point) => {
      const expected = expectedByLabel.get(point.label);
      if (!expected) throw new E2EApiError(`Missing expected answer for ${point.label}.`);
      return { pointId: point.pointId, text: expected };
    });
  return api<WorkerViewDTO>(baseURL, "POST", `/api/w/${token}/answers`, {
    body: { round: worker.round, answers },
  });
}
