import type { Provider } from "../../../shared/constants";
import type { StageName } from "../../../shared/models";

export type AiErrorCode =
  | "missing_gateway_env"
  | "timeout"
  | "rate_limited"
  | "http"
  | "invalid_json"
  | "schema"
  | "credit_guard"
  | "config"
  | "empty_response";

export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly provider: Provider | null;
  readonly model: string | null;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly details: unknown;

  constructor(
    code: AiErrorCode,
    message: string,
    options: {
      provider?: Provider | null;
      model?: string | null;
      status?: number | null;
      retryable?: boolean;
      details?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.provider = options.provider ?? null;
    this.model = options.model ?? null;
    this.status = options.status ?? null;
    this.retryable =
      options.retryable ?? (code !== "credit_guard" && code !== "config");
    this.details = options.details;
  }
}

export function isAiError(error: unknown): error is AiError {
  return error instanceof AiError;
}

export type AiContext = {
  crewId?: string | null;
  briefId?: string | null;
  /** Ignore the stage cache for an explicit live run. */
  skipCache?: boolean;
  /** Human-facing scope, e.g. "translate:es" in telemetry. */
  languageCode?: string | null;
};

export type StageMeta = {
  stage: StageName;
  provider: Provider;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  estCredits: number;
  cached: boolean;
  fallback: boolean;
  repaired: boolean;
  at: string;
};

export type AiResult<T> = {
  data: T;
  meta: StageMeta;
};

export type CachedStage = {
  key: string;
  stage: string;
  model: string;
  output: unknown;
  sourceCallId: number | null;
  createdAt: Date;
  latencyMs: number | null;
};

export type CallTelemetry = {
  crewId: string | null;
  briefId: string | null;
  stage: StageName;
  provider: Provider;
  model: string;
  languageCode: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  ok: boolean;
  isFallback: boolean;
  fromCache: boolean;
  estCredits: number;
  error: string | null;
};

export interface AiStore {
  getCachedStage(key: string): Promise<CachedStage | null>;
  putCachedStage(entry: {
    key: string;
    stage: StageName;
    model: string;
    output: unknown;
    sourceCallId: number | null;
  }): Promise<void>;
  recordCall(call: CallTelemetry): Promise<number | null>;
  creditsUsed(): Promise<number>;
  lastProviderForLanguage(
    briefId: string,
    stage: StageName,
    languageCode: string,
  ): Promise<Provider | null>;
}
