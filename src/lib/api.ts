export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly hint?: string;

  constructor(status: number, code: string, message: string, hint?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

type ErrorBody = {
  error?: { code?: string; message?: string; hint?: string };
};

export async function apiFetch<T>(
  path: string,
  init: RequestInit & { crewToken?: string | null } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (init.crewToken) {
    headers.set("X-Crew-Token", init.crewToken);
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(
      0,
      "network_error",
      "Readback could not reach the server.",
      "Check your connection and try again.",
    );
  }

  if (!response.ok) {
    let body: ErrorBody = {};
    try {
      body = (await response.json()) as ErrorBody;
    } catch {
      // Fall through to a status-based message.
    }
    throw new ApiError(
      response.status,
      body.error?.code ?? "request_failed",
      body.error?.message ?? `Request failed with status ${response.status}.`,
      body.error?.hint,
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export type CreateCrewResponse = {
  crewId: string;
  crewToken: string;
  briefId: string;
};

export function createCrew(): Promise<CreateCrewResponse> {
  return apiFetch<CreateCrewResponse>("/api/crews", { method: "POST", body: "{}" });
}
