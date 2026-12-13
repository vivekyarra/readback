import { createHash } from "node:crypto";
import type { z } from "zod";

import type { Provider } from "../../../shared/constants";
import { creditsFor, modelProvider } from "../../../shared/models";
import type { StageName } from "../../../shared/models";
import { stableStringify } from "../events";
import { chooseFallback, infoForModel, modelForStage } from "../models";
import {
  creditCap,
  creditSummary,
  liveStageAllowed,
  modeExplanation,
  type CreditMode,
} from "./credits";
import { parseJsonWithSchema } from "./json";
import { transcribePrompt } from "./prompts";
import { callProvider, transcribeAudio } from "./providers";
import { transcribeSchema } from "./schemas";
import { dbAiStore } from "./store";
import {
  AiError,
  isAiError,
  type AiContext,
  type AiResult,
  type AiStore,
  type StageMeta,
} from "./types";
import type { LanguageInfo } from "../../../shared/languages";

export type JsonCallSpec<T> = {
  stage: StageName;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  context?: AiContext;
  temperature?: number;
  maxOutputTokens?: number;
  /** Providers that would break an independence rule for this call. */
  disallowProviders?: readonly Provider[];
  /** Force the first model, e.g. a third grader after a provider collision. */
  forceModel?: string;
  /** Semantic check after Zod. Return an error message, or null when valid. */
  validate?: (data: T) => string | null;
};

type AttemptSuccess<T> = {
  ok: true;
  data: T;
  meta: StageMeta;
  callId: number | null;
};

type AttemptFailure = {
  ok: false;
  error: AiError;
  callId: number | null;
};

type AttemptOutcome<T> = AttemptSuccess<T> | AttemptFailure;

const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_NORMAL_MAX_TOKENS = 1600;

export class AiClient {
  private readonly store: AiStore;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  private readonly cap: number;
  private creditSnapshot: { summary: ReturnType<typeof creditSummary>; at: number } | null = null;

  constructor(options: {
    store?: AiStore;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: () => Date;
    cap?: number;
  } = {}) {
    this.store = options.store ?? dbAiStore;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 24_000;
    this.now = options.now ?? (() => new Date());
    this.cap = options.cap ?? creditCap();
  }

  async creditState(force = false): Promise<ReturnType<typeof creditSummary>> {
    const now = Date.now();
    if (!force && this.creditSnapshot && now - this.creditSnapshot.at < 3_000) {
      return this.creditSnapshot.summary;
    }
    const used = await this.store.creditsUsed();
    const summary = creditSummary(used, this.cap);
    this.creditSnapshot = { summary, at: now };
    return summary;
  }

  async mode(): Promise<CreditMode> {
    return (await this.creditState()).mode;
  }

  async json<T>(spec: JsonCallSpec<T>): Promise<AiResult<T>> {
    const context = spec.context ?? {};
    const plan = modelForStage(spec.stage);
    const primaryModel = spec.forceModel ?? plan.primary;
    const primaryProvider = modelProvider(primaryModel);
    const temperature = spec.temperature ?? DEFAULT_TEMPERATURE;
    const maxOutputTokens = spec.maxOutputTokens ?? DEFAULT_NORMAL_MAX_TOKENS;
    const key = cacheKey(spec.stage, primaryModel, {
      system: spec.system,
      user: spec.user,
      temperature,
      maxOutputTokens,
    });

    const summary = await this.creditState();
    const skipCacheRequested = context.skipCache === true;
    const allowSkipCache = summary.mode === "normal";
    const useCache = !skipCacheRequested || !allowSkipCache;

    if (useCache) {
      const cached = await this.readCache(key, spec);
      if (cached) {
        await this.safeRecord({
          crewId: context.crewId ?? null,
          briefId: context.briefId ?? null,
          stage: spec.stage,
          provider: cached.provider,
          model: cached.model,
          languageCode: context.languageCode ?? null,
          latencyMs: cached.latencyMs,
          inputTokens: 0,
          outputTokens: 0,
          ok: true,
          isFallback: false,
          fromCache: true,
          estCredits: 0,
          error: null,
        });
        return {
          data: cached.data,
          meta: {
            stage: spec.stage,
            provider: cached.provider,
            model: cached.model,
            latencyMs: cached.latencyMs,
            inputTokens: 0,
            outputTokens: 0,
            estCredits: 0,
            cached: true,
            fallback: false,
            repaired: false,
            at: cached.at,
          },
        };
      }
    }

    if (!liveStageAllowed(spec.stage, summary.mode)) {
      throw new AiError("credit_guard", modeExplanation(summary.mode), {
        provider: primaryProvider,
        model: primaryModel,
        retryable: false,
        details: { stage: spec.stage, mode: summary.mode },
      });
    }

    const fallbackModel = chooseFallback(
      spec.stage,
      spec.disallowProviders ?? [],
      [primaryModel],
    );
    const fallbackProvider = modelProvider(fallbackModel);

    let attempt = await this.attemptModel(
      primaryModel,
      primaryProvider,
      spec,
      temperature,
      maxOutputTokens,
      false,
    );
    let repaired = false;
    let usedFallback = false;

    if (!attempt.ok) {
      if (attempt.error.code === "invalid_json" || attempt.error.code === "schema") {
        repaired = true;
        const repairUser = repairMessage(spec.user, attempt.error.message, attempt.error.details);
        const repairAttempt = await this.attemptModel(
          primaryModel,
          primaryProvider,
          { ...spec, user: repairUser },
          temperature,
          maxOutputTokens,
          false,
        );
        if (repairAttempt.ok) {
          attempt = repairAttempt;
        } else {
          attempt = repairAttempt.error.retryable ? repairAttempt : attempt;
        }
      }

      if (!attempt.ok && fallbackModel && fallbackProvider !== primaryProvider) {
        usedFallback = true;
        const fallbackAttempt = await this.attemptModel(
          fallbackModel,
          fallbackProvider,
          spec,
          temperature,
          maxOutputTokens,
          true,
        );
        if (fallbackAttempt.ok) {
          attempt = fallbackAttempt;
        } else if (fallbackAttempt.error.code === "invalid_json" || fallbackAttempt.error.code === "schema") {
          repaired = true;
          const repairUser = repairMessage(
            spec.user,
            fallbackAttempt.error.message,
            fallbackAttempt.error.details,
          );
          const repairedFallback = await this.attemptModel(
            fallbackModel,
            fallbackProvider,
            { ...spec, user: repairUser },
            temperature,
            maxOutputTokens,
            true,
          );
          if (repairedFallback.ok) {
            attempt = repairedFallback;
          } else {
            attempt = repairedFallback;
          }
        } else {
          attempt = fallbackAttempt;
        }
      }
    }

    if (!attempt.ok) throw attempt.error;

    if (useCache) {
      await this.safeCache({
        key,
        stage: spec.stage,
        model: attempt.meta.model,
        output: attempt.data,
        sourceCallId: attempt.callId,
      });
    }

    return {
      data: attempt.data,
      meta: {
        ...attempt.meta,
        fallback: usedFallback,
        repaired,
      },
    };
  }

  async transcribe(input: {
    language: LanguageInfo;
    mimeType: string;
    base64: string;
    context?: AiContext;
  }): Promise<AiResult<{ text: string }>> {
    const summary = await this.creditState();
    if (!liveStageAllowed("transcribe", summary.mode)) {
      throw new AiError("credit_guard", modeExplanation(summary.mode), {
        retryable: false,
        details: { stage: "transcribe", mode: summary.mode },
      });
    }

    const plan = modelForStage("transcribe");
    const provider = modelProvider(plan.primary);
    const prompt = transcribePrompt(input.language);
    const at = this.now();
    const started = Date.now();
    let result;
    try {
      result = await transcribeAudio(
        {
          model: plan.primary,
          system: prompt.system,
          prompt: prompt.user,
          mimeType: input.mimeType,
          base64: input.base64,
        },
        { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs },
      );
    } catch (error) {
      const aiError = toAiError(error, provider, plan.primary);
      await this.safeRecord({
        crewId: input.context?.crewId ?? null,
        briefId: input.context?.briefId ?? null,
        stage: "transcribe",
        provider,
        model: plan.primary,
        languageCode: input.language.code,
        latencyMs: Date.now() - started,
        inputTokens: 0,
        outputTokens: 0,
        ok: false,
        isFallback: false,
        fromCache: false,
        estCredits: 0,
        error: aiError.message,
      });
      throw aiError;
    }

    const latencyMs = Date.now() - started;
    const credits = creditsFor(plan.primary, result.inputTokens, result.outputTokens);
    const parsed = parseJsonWithSchema(transcribeSchema, result.text);
    await this.safeRecord({
      crewId: input.context?.crewId ?? null,
      briefId: input.context?.briefId ?? null,
      stage: "transcribe",
      provider,
      model: plan.primary,
      languageCode: input.language.code,
      latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      ok: parsed.ok,
      isFallback: false,
      fromCache: false,
      estCredits: credits,
      error: parsed.ok ? null : parsed.message,
    });
    if (!parsed.ok) {
      this.addSpend(credits);
      throw new AiError("invalid_json", `Voice transcription was not usable: ${parsed.message}`, {
        provider,
        model: plan.primary,
        details: parsed.message,
      });
    }
    this.addSpend(credits);
    return {
      data: parsed.data,
      meta: {
        stage: "transcribe",
        provider,
        model: plan.primary,
        latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        estCredits: credits,
        cached: false,
        fallback: false,
        repaired: false,
        at: at.toISOString(),
      },
    };
  }

  private async attemptModel<T>(
    model: string,
    provider: Provider,
    spec: JsonCallSpec<T>,
    temperature: number,
    maxOutputTokens: number,
    isFallback: boolean,
  ): Promise<AttemptOutcome<T>> {
    const at = this.now();
    const started = Date.now();
    let response;
    try {
      response = await callProvider(
        {
          provider,
          model,
          system: spec.system,
          user: spec.user,
          temperature,
          maxOutputTokens,
        },
        { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs },
      );
    } catch (error) {
      const aiError = toAiError(error, provider, model);
      await this.safeRecord({
        crewId: spec.context?.crewId ?? null,
        briefId: spec.context?.briefId ?? null,
        stage: spec.stage,
        provider,
        model,
        languageCode: spec.context?.languageCode ?? null,
        latencyMs: Date.now() - started,
        inputTokens: 0,
        outputTokens: 0,
        ok: false,
        isFallback,
        fromCache: false,
        estCredits: 0,
        error: aiError.message,
      });
      return { ok: false, error: aiError, callId: null };
    }

    const latencyMs = Date.now() - started;
    const credits = creditsFor(model, response.inputTokens, response.outputTokens);
    const parsed = parseJsonWithSchema(spec.schema, response.text);
    let failure: AiError | null = null;

    if (!parsed.ok) {
      failure = new AiError(
        parsed.message.includes("no JSON") ? "invalid_json" : "schema",
        `The model returned JSON that did not match the ${spec.stage} schema: ${parsed.message}`,
        {
          provider,
          model,
          retryable: true,
          details: { raw: response.text.slice(0, 1500), message: parsed.message },
        },
      );
    } else if (spec.validate) {
      const semantic = spec.validate(parsed.data);
      if (semantic) {
        failure = new AiError(
          "schema",
          `The model returned structurally valid JSON that did not fit the ${spec.stage} stage: ${semantic}`,
          {
            provider,
            model,
            retryable: true,
            details: { raw: response.text.slice(0, 1500), message: semantic },
          },
        );
      }
    }

    const callId = await this.safeRecord({
      crewId: spec.context?.crewId ?? null,
      briefId: spec.context?.briefId ?? null,
      stage: spec.stage,
      provider,
      model,
      languageCode: spec.context?.languageCode ?? null,
      latencyMs,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      ok: failure === null,
      isFallback,
      fromCache: false,
      estCredits: credits,
      error: failure?.message ?? null,
    });
    this.addSpend(credits);

    if (failure) return { ok: false, error: failure, callId };
    if (!parsed.ok) {
      throw new AiError("schema", `Unreachable: ${parsed.message}`, {
        provider,
        model,
        retryable: true,
      });
    }

    const meta: StageMeta = {
      stage: spec.stage,
      provider,
      model,
      latencyMs,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      estCredits: credits,
      cached: false,
      fallback: isFallback,
      repaired: false,
      at: at.toISOString(),
    };
    return { ok: true, data: parsed.data, meta, callId };
  }

  private async readCache<T>(
    key: string,
    spec: JsonCallSpec<T>,
  ): Promise<{
    data: T;
    model: string;
    provider: Provider;
    latencyMs: number;
    at: string;
  } | null> {
    const cached = await this.store.getCachedStage(key).catch(() => null);
    if (!cached) return null;
    const parsed = parseJsonWithSchema(spec.schema, JSON.stringify(cached.output));
    if (!parsed.ok) return null;
    if (spec.validate) {
      const semantic = spec.validate(parsed.data);
      if (semantic) return null;
    }
    return {
      data: parsed.data,
      model: cached.model,
      provider: modelProvider(cached.model),
      latencyMs: cached.latencyMs ?? 0,
      at: cached.createdAt.toISOString(),
    };
  }

  private async safeRecord(call: Parameters<AiStore["recordCall"]>[0]): Promise<number | null> {
    try {
      return await this.store.recordCall(call);
    } catch (error) {
      console.error(
        `ai_calls insert failed for ${call.stage}/${call.model}:`,
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  }

  private async safeCache(entry: Parameters<AiStore["putCachedStage"]>[0]): Promise<void> {
    try {
      await this.store.putCachedStage(entry);
    } catch (error) {
      console.error(
        `stage_cache insert failed for ${entry.stage}/${entry.model}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  private addSpend(credits: number): void {
    if (!this.creditSnapshot || credits <= 0) return;
    const previous = this.creditSnapshot.summary;
    this.creditSnapshot = {
      summary: creditSummary(previous.used + credits, previous.cap),
      at: Date.now(),
    };
  }
}

export function cacheKey(
  stage: string,
  model: string,
  input: { system: string; user: string; temperature: number; maxOutputTokens: number },
): string {
  return createHash("sha256")
    .update(
      stableStringify({
        stage,
        model,
        ...input,
      }),
    )
    .digest("hex");
}

function repairMessage(originalUser: string, issue: string, details: unknown): string {
  const raw =
    details && typeof details === "object" && "raw" in details
      ? String((details as { raw?: unknown }).raw ?? "")
      : "";
  const previous = raw.length > 0 ? `\n<previous_output>${raw.slice(0, 1500)}</previous_output>` : "";
  return `${originalUser}${previous}\n\nYour last output was not valid JSON for this schema: ${issue}. Return only valid JSON.`;
}

function toAiError(error: unknown, provider: Provider, model: string): AiError {
  if (isAiError(error)) return error;
  return new AiError(
    "http",
    `${provider} call failed: ${error instanceof Error ? error.message : String(error)}`,
    {
      provider,
      model,
      retryable: true,
      details: error instanceof Error ? error.message : String(error),
    },
  );
}

export function modelInfo(modelId: string): { provider: Provider } {
  return { provider: infoForModel(modelId).provider };
}

export function aiClient(options?: ConstructorParameters<typeof AiClient>[0]): AiClient {
  return new AiClient(options);
}
