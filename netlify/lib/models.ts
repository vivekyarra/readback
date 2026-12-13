import { MODELS, STAGE_MODELS, modelProvider } from "../../shared/models";
import type { ModelInfo, StageModelPlan, StageName } from "../../shared/models";
import { PROVIDERS, type Provider } from "../../shared/constants";

/**
 * Server-side model resolution.
 *
 * `shared/models.ts` stays pure so the browser can import the same price table.
 * Environment overrides only exist on the server, which is why they live here.
 */

export class ModelConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelConfigError";
  }
}

export function modelForStage(stage: StageName): StageModelPlan {
  const base = STAGE_MODELS[stage];
  const override = process.env[`MODEL_${stage.toUpperCase()}`]?.trim();
  if (!override) return base;
  if (!MODELS[override]) {
    throw new ModelConfigError(
      `MODEL_${stage.toUpperCase()}=${override} is not in the price table. Add it to shared/models.ts first so the credit guard can count it.`,
    );
  }
  return { ...base, primary: override };
}

export function infoForModel(modelId: string): ModelInfo {
  const info = MODELS[modelId];
  if (!info) {
    throw new ModelConfigError(`No price information for model ${modelId}.`);
  }
  return info;
}

export function providerForModel(modelId: string): Provider {
  return infoForModel(modelId).provider;
}

/**
 * Pick a fallback that keeps the provider story intact. If the configured
 * fallback is disallowed (for example it is the same provider as the grader we
 * are trying to stay independent from), choose the cheapest model from another
 * provider.
 */
export function chooseFallback(
  stage: StageName,
  disallowedProviders: readonly Provider[] = [],
  excludedModels: readonly string[] = [],
): string {
  const plan = modelForStage(stage);
  const fallbackProvider = modelProvider(plan.fallback);
  if (
    !disallowedProviders.includes(fallbackProvider) &&
    !excludedModels.includes(plan.fallback)
  ) {
    return plan.fallback;
  }

  const primaryProvider = modelProvider(plan.primary);
  const candidates = Object.values(MODELS)
    .filter(
      (model) =>
        model.id !== plan.primary &&
        !excludedModels.includes(model.id) &&
        !disallowedProviders.includes(model.provider) &&
        model.provider !== primaryProvider,
    )
    .sort(priceRank);

  const chosen =
    candidates[0] ?? Object.values(MODELS).filter((model) => !excludedModels.includes(model.id)).sort(priceRank)[0];
  if (!chosen) {
    throw new ModelConfigError(`No usable model left for stage ${stage}.`);
  }
  return chosen.id;
}

/** Deterministic model for a third opinion when two graders collide. */
export function independentModelForProvider(
  providerToAvoid: Provider,
  exclude: readonly string[] = [],
): string {
  const candidate = Object.values(MODELS)
    .filter((model) => model.provider !== providerToAvoid && !exclude.includes(model.id))
    .sort(priceRank)[0];
  if (!candidate) {
    throw new ModelConfigError(`No model from a provider other than ${providerToAvoid}.`);
  }
  return candidate.id;
}

function priceRank(a: ModelInfo, b: ModelInfo): number {
  return a.inputPerMillion * 8 + a.outputPerMillion - (b.inputPerMillion * 8 + b.outputPerMillion);
}

/** Health output only ever reveals presence, never a key. */
export function gatewayPresence(): Record<Provider, boolean> {
  return {
    anthropic: Boolean(process.env.ANTHROPIC_BASE_URL && process.env.ANTHROPIC_API_KEY),
    google: Boolean(
      (process.env.GOOGLE_GEMINI_BASE_URL || process.env.GEMINI_BASE_URL) &&
        (process.env.GEMINI_API_KEY || process.env.GOOGLE_GEMINI_API_KEY),
    ),
    openai: Boolean(process.env.OPENAI_BASE_URL && process.env.OPENAI_API_KEY),
  };
}

export function allProviders(): readonly Provider[] {
  return PROVIDERS;
}
