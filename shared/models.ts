import type { Provider } from "./constants";

export type StageName =
  | "split"
  | "translate"
  | "backtranslate"
  | "compare"
  | "grade_a"
  | "grade_b"
  | "clarify"
  | "simulate"
  | "suggest"
  | "transcribe";

export type ModelInfo = {
  id: string;
  provider: Provider;
  /** USD per 1M input tokens. Estimates used for the in-app budget display. */
  inputPerMillion: number;
  /** USD per 1M output tokens. Estimates used for the in-app budget display. */
  outputPerMillion: number;
};

export const MODELS: Record<string, ModelInfo> = {
  "claude-haiku-5-5": {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    inputPerMillion: 1,
    outputPerMillion: 5,
  },
  "gemini-3.8-flash": {
    id: "gemini-3.8-flash",
    provider: "google",
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
  },
  "gpt-5.4-nano": {
    id: "gpt-5.4-nano",
    provider: "openai",
    inputPerMillion: 0.05,
    outputPerMillion: 0.4,
  },
  "gpt-5.4-mini": {
    id: "gpt-5.4-mini",
    provider: "openai",
    inputPerMillion: 0.25,
    outputPerMillion: 2,
  },
};

export type StageModelPlan = {
  primary: string;
  fallback: string;
};

/**
 * Free-plan policy: cheapest model per provider, providers kept deliberately
 * different where the safety story depends on it (translator vs back-translator,
 * grader A vs grader B).
 */
export const STAGE_MODELS: Record<StageName, StageModelPlan> = {
  split: { primary: "claude-haiku-5-5", fallback: "gpt-5.4-mini" },
  translate: { primary: "claude-haiku-5-5", fallback: "gpt-5.4-mini" },
  backtranslate: { primary: "gemini-3.8-flash", fallback: "claude-haiku-5-5" },
  compare: { primary: "gpt-5.4-nano", fallback: "claude-haiku-5-5" },
  grade_a: { primary: "gpt-5.4-nano", fallback: "claude-haiku-5-5" },
  grade_b: { primary: "gemini-3.8-flash", fallback: "claude-haiku-5-5" },
  clarify: { primary: "claude-haiku-5-5", fallback: "gpt-5.4-mini" },
  simulate: { primary: "claude-haiku-5-5", fallback: "gemini-3.8-flash" },
  suggest: { primary: "claude-haiku-5-5", fallback: "gpt-5.4-mini" },
  transcribe: { primary: "gemini-3.8-flash", fallback: "gemini-3.8-flash" },
};

/** $1 = 180 Netlify credits. */
export const CREDITS_PER_USD = 180;

export function creditsFor(modelId: string, inputTokens: number, outputTokens: number): number {
  const model = MODELS[modelId];
  if (!model) return 0;
  const usd =
    (Math.max(0, inputTokens) / 1_000_000) * model.inputPerMillion +
    (Math.max(0, outputTokens) / 1_000_000) * model.outputPerMillion;
  return Math.round(usd * CREDITS_PER_USD * 10_000) / 10_000;
}

export function modelProvider(modelId: string): Provider {
  return MODELS[modelId]?.provider ?? "anthropic";
}

export function modelForStage(stage: StageName): StageModelPlan {
  const envOverride = process.env[`MODEL_${stage.toUpperCase()}`];
  const plan = STAGE_MODELS[stage];
  return envOverride ? { ...plan, primary: envOverride } : plan;
}
