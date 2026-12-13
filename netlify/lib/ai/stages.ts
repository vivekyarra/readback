import type { Provider } from "../../../shared/constants";
import type { LanguageInfo } from "../../../shared/languages";
import { languageByCode } from "../../../shared/languages";
import type { StageName } from "../../../shared/models";
import { finalVerdict, isSeriousDrift } from "../../../shared/verdict";
import type { FinalVerdict } from "../../../shared/verdict";
import { AiClient } from "./client";
import { independentModelForProvider, modelForStage } from "../models";
import { modelProvider } from "../../../shared/models";
import {
  backtranslatePrompt,
  clarifyPrompt,
  comparePrompt,
  gradePrompt,
  simulatePrompt,
  splitPrompt,
  suggestPrompt,
  translatePrompt,
  type PromptAnswer,
  type PromptPoint,
  type PromptWorker,
} from "./prompts";
import {
  backtranslateSchema,
  clarifySchema,
  compareSchema,
  gradeSchema,
  simulateSchema,
  splitSchema,
  suggestSchema,
  translateSchema,
  type Ambiguity,
  type BacktranslateItem,
  type SplitOutput,
  type ClarifyOutput,
  type CompareOutput,
  type GradeItem,
  type GradeOutput,
  type SplitPoint,
  type SuggestOutput,
  type TranslationItem,
} from "./schemas";
import type { AiError, AiResult, StageMeta } from "./types";

let sharedClient: AiClient | null = null;

export function defaultAiClient(): AiClient {
  if (!sharedClient) sharedClient = new AiClient();
  return sharedClient;
}

export type SplitResult =
  | {
      kind: "instruction";
      points: SplitPoint[];
      ambiguities: Ambiguity[];
      meta: StageMeta;
    }
  | {
      kind: "not_instruction";
      meta: StageMeta;
    };

export async function splitInstruction(
  instruction: string,
  client: AiClient = defaultAiClient(),
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean },
): Promise<SplitResult> {
  const prompt = splitPrompt(instruction);
  const result = await client.json({
    stage: "split",
    system: prompt.system,
    user: prompt.user,
    schema: splitSchema,
    temperature: 0.2,
    context,
    validate: validateSplit,
  });

  if ("error" in result.data) {
    return { kind: "not_instruction", meta: result.meta };
  }

  const ordered = [...result.data.points].sort(
    (a, b) => Number(a.label.slice(1)) - Number(b.label.slice(1)),
  );
  const points = ordered.map((point, index) => ({
    ...point,
    label: `P${index + 1}`,
  }));

  return {
    kind: "instruction",
    points,
    ambiguities: result.data.ambiguities,
    meta: result.meta,
  };
}

function validateSplit(data: SplitOutput): string | null {
  if ("error" in data) return null;
  const points = data.points;
  if (points.length === 0) return "no points";
  const labels = new Set<string>();
  for (const point of points) {
    if (labels.has(point.label)) return `duplicate label ${point.label}`;
    labels.add(point.label);
    const words = point.text.trim().split(/\s+/).length;
    if (words > 20) return `${point.label} has ${words} words; maximum is 15`;
    if (!point.check_question.trim().endsWith("?")) {
      return `${point.label} check_question must be a question`;
    }
    if (/^(is|are|do|does|did|can|could|will|would|should|have|has)\b/i.test(point.check_question.trim())) {
      return `${point.label} check_question must not be answerable yes/no`;
    }
  }
  return null;
}

export type TranslateResult = {
  languageCode: string;
  items: TranslationItem[];
  meta: StageMeta;
};

export async function translatePoints(
  language: LanguageInfo,
  points: readonly PromptPoint[],
  options: {
    feedback?: readonly { label: string; note: string }[];
    client?: AiClient;
    context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
  } = {},
): Promise<TranslateResult> {
  const client = options.client ?? defaultAiClient();
  const prompt = translatePrompt(language, points, options.feedback ?? []);
  const result = await client.json({
    stage: "translate",
    system: prompt.system,
    user: prompt.user,
    schema: translateSchema,
    temperature: 0.2,
    context: { ...options.context, languageCode: language.code },
    validate: (data) => coverage(points.map((point) => point.label), data.items),
  });
  return { languageCode: language.code, items: result.data.items, meta: result.meta };
}

export type BacktranslateResult = {
  languageCode: string;
  items: BacktranslateItem[];
  meta: StageMeta;
};

export async function backtranslate(
  language: LanguageInfo,
  items: readonly { label: string; text_native: string; question_native: string }[],
  options: {
    disallowProviders?: readonly Provider[];
    client?: AiClient;
    context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
  } = {},
): Promise<BacktranslateResult> {
  const client = options.client ?? defaultAiClient();
  const prompt = backtranslatePrompt(language, items);
  const result = await client.json({
    stage: "backtranslate",
    system: prompt.system,
    user: prompt.user,
    schema: backtranslateSchema,
    temperature: 0.2,
    context: { ...options.context, languageCode: language.code },
    disallowProviders: options.disallowProviders,
    validate: (data) => coverage(items.map((item) => item.label), data.items),
  });
  return { languageCode: language.code, items: result.data.items, meta: result.meta };
}

export type CompareResult = {
  languageCode: string;
  items: CompareOutput["items"];
  meta: StageMeta;
};

export async function compareTranslations(
  language: LanguageInfo,
  points: readonly PromptPoint[],
  backs: readonly BacktranslateItem[],
  options: {
    client?: AiClient;
    context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
  } = {},
): Promise<CompareResult> {
  const client = options.client ?? defaultAiClient();
  const prompt = comparePrompt(points, backs);
  const result = await client.json({
    stage: "compare",
    system: prompt.system,
    user: prompt.user,
    schema: compareSchema,
    temperature: 0.2,
    context: { ...options.context, languageCode: language.code },
    validate: (data) => coverage(backs.map((item) => item.label), data.items),
  });
  return { languageCode: language.code, items: result.data.items, meta: result.meta };
}

export type VerifiedPoint = {
  label: string;
  attempt: number;
  textNative: string;
  questionNative: string;
  textBack: string;
  questionBack: string;
  verdict: CompareOutput["items"][number]["verdict"];
  note: string;
  critical: boolean;
};

export type VerifyLanguageResult = {
  languageCode: string;
  items: VerifiedPoint[];
  action: "verified" | "needs_approval" | "warn";
  failedCritical: boolean;
  seriousLabels: string[];
  /** First-pass blind back-translations and comparisons, kept for the ledger. */
  first: {
    backs: BacktranslateItem[];
    compares: CompareOutput["items"];
  };
  retry: {
    labels: string[];
    translations: TranslationItem[];
    backs: BacktranslateItem[];
    compares: CompareOutput["items"];
    metas: StageMeta[];
    failed: boolean;
  } | null;
  metas: StageMeta[];
};

export async function verifyLanguage(input: {
  language: LanguageInfo;
  points: readonly PromptPoint[];
  translations: readonly TranslationItem[];
  translatorProvider?: Provider | null;
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<VerifyLanguageResult> {
  const client = input.client ?? defaultAiClient();
  const { language, points, translations } = input;
  const context = {
    crewId: input.context?.crewId ?? null,
    briefId: input.context?.briefId ?? null,
    skipCache: input.context?.skipCache,
  };

  const firstBacks = await backtranslate(language, translations, {
    client,
    context,
    disallowProviders: input.translatorProvider ? [input.translatorProvider] : [],
  });
  const firstCompare = await compareTranslations(language, points, firstBacks.items, {
    client,
    context,
  });

  const firstByLabel = new Map(firstCompare.items.map((item) => [item.label, item]));
  const translationByLabel = new Map(translations.map((item) => [item.label, item]));
  const backByLabel = new Map(firstBacks.items.map((item) => [item.label, item]));
  const seriousLabels = firstCompare.items
    .filter((item) => isSeriousDrift(item.verdict))
    .map((item) => item.label);

  const metas: StageMeta[] = [firstBacks.meta, firstCompare.meta];

  let retry: VerifyLanguageResult["retry"] = null;
  let finalTranslations = translations;
  let finalBacks = firstBacks.items;
  let finalCompare = firstCompare.items;

  if (seriousLabels.length > 0) {
    const feedback = seriousLabels.map((label) => ({
      label,
      note: firstByLabel.get(label)?.note || "key meaning changed",
    }));

    try {
      // Only the drifted points are re-translated: the others already passed a
      // blind comparison and re-writing them would spend credits for nothing.
      const retryPointsInput = points.filter((point) => seriousLabels.includes(point.label));
      const retryTranslate = await translatePoints(language, retryPointsInput, {
        client,
        context,
        feedback,
      });
      const retryTranslationByLabel = new Map(retryTranslate.items.map((item) => [item.label, item]));
      const retryInputs = seriousLabels
        .map((label) => retryTranslationByLabel.get(label))
        .filter((item): item is TranslationItem => Boolean(item));

      const retryBacks = await backtranslate(language, retryInputs, {
        client,
        context,
        disallowProviders: input.translatorProvider ? [input.translatorProvider] : [],
      });
      const retryPoints = points.filter((point) => seriousLabels.includes(point.label));
      const retryCompare = await compareTranslations(language, retryPoints, retryBacks.items, {
        client,
        context,
      });

      metas.push(retryTranslate.meta, retryBacks.meta, retryCompare.meta);
      retry = {
        labels: seriousLabels,
        translations: retryInputs,
        backs: retryBacks.items,
        compares: retryCompare.items,
        metas: [retryTranslate.meta, retryBacks.meta, retryCompare.meta],
        failed: false,
      };

      const retryTranslationLabels = new Set(retryInputs.map((item) => item.label));
      finalTranslations = translations.map((item) =>
        retryTranslationLabels.has(item.label)
          ? retryTranslationByLabel.get(item.label) ?? item
          : item,
      );
      const retryBackLabels = new Set(retryBacks.items.map((item) => item.label));
      finalBacks = firstBacks.items.map((item) => {
        if (!retryBackLabels.has(item.label)) return item;
        return retryBacks.items.find((candidate) => candidate.label === item.label) ?? item;
      });
      const retryCompareLabels = new Set(retryCompare.items.map((item) => item.label));
      finalCompare = firstCompare.items.map((item) => {
        if (!retryCompareLabels.has(item.label)) return item;
        return retryCompare.items.find((candidate) => candidate.label === item.label) ?? item;
      });
    } catch {
      retry = {
        labels: seriousLabels,
        translations: [],
        backs: [],
        compares: [],
        metas: [],
        failed: true,
      };
    }
  }

  const finalCompareByLabel = new Map(finalCompare.map((item) => [item.label, item]));
  const finalBackByLabel = new Map(finalBacks.map((item) => [item.label, item]));
  const finalTranslationByLabel = new Map(finalTranslations.map((item) => [item.label, item]));

  const items: VerifiedPoint[] = points.map((point) => {
    const translation = finalTranslationByLabel.get(point.label) ?? translationByLabel.get(point.label);
    const back = finalBackByLabel.get(point.label) ?? backByLabel.get(point.label);
    const compare = finalCompareByLabel.get(point.label) ?? firstByLabel.get(point.label);
    return {
      label: point.label,
      attempt: retry && retry.labels.includes(point.label) && !retry.failed ? 2 : 1,
      textNative: translation?.text_native ?? "",
      questionNative: translation?.question_native ?? "",
      textBack: back?.text_back ?? "",
      questionBack: back?.question_back ?? "",
      verdict: compare?.verdict ?? "meaning_changed",
      note: compare?.note ?? "No comparison returned for this point.",
      critical: point.critical,
    };
  });

  const seriousFinal = items.filter((item) => isSeriousDrift(item.verdict));
  const failedCritical = seriousFinal.some((item) => item.critical);
  const action: VerifyLanguageResult["action"] =
    seriousFinal.length === 0 ? "verified" : failedCritical ? "needs_approval" : "warn";

  return {
    languageCode: language.code,
    items,
    action,
    failedCritical,
    seriousLabels: seriousFinal.map((item) => item.label),
    first: {
      backs: firstBacks.items,
      compares: firstCompare.items,
    },
    retry,
    metas,
  };
}

export type GradedPoint = {
  label: string;
  finalVerdict: FinalVerdict;
  summary: string | null;
  answerEnglish: string | null;
  evidenceQuote: string | null;
  graderA: GradeItem | null;
  graderB: GradeItem | null;
};

export type GradePairResult = {
  items: GradedPoint[];
  metas: StageMeta[];
  providers: { a: Provider | null; b: Provider | null };
  failures: { a: string | null; b: string | null };
};

export async function gradeAnswerPair(input: {
  language: LanguageInfo;
  points: readonly PromptPoint[];
  answers: readonly PromptAnswer[];
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<GradePairResult> {
  const client = input.client ?? defaultAiClient();
  const prompt = gradePrompt(input.language, input.points, input.answers);
  const context = {
    crewId: input.context?.crewId ?? null,
    briefId: input.context?.briefId ?? null,
    skipCache: input.context?.skipCache,
  };

  const [aSettled, bSettled] = await Promise.allSettled([
    client.json({
      stage: "grade_a",
      system: prompt.system,
      user: prompt.user,
      schema: gradeSchema,
      temperature: 0.2,
      context: { ...context, languageCode: input.language.code },
      validate: (data) => coverage(input.answers.map((answer) => answer.label), data.items),
    }),
    client.json({
      stage: "grade_b",
      system: prompt.system,
      user: prompt.user,
      schema: gradeSchema,
      temperature: 0.2,
      context: { ...context, languageCode: input.language.code },
      disallowProviders: [modelProvider(modelForStage("grade_a").primary)],
      validate: (data) => coverage(input.answers.map((answer) => answer.label), data.items),
    }),
  ]);

  let a: AiResult<GradeOutput> | null = aSettled.status === "fulfilled" ? aSettled.value : null;
  let b: AiResult<GradeOutput> | null = bSettled.status === "fulfilled" ? bSettled.value : null;
  const metas: StageMeta[] = [];
  if (a) metas.push(a.meta);
  if (b) metas.push(b.meta);

  const failures = {
    a: aSettled.status === "rejected" ? errorText(aSettled.reason) : null,
    b: bSettled.status === "rejected" ? errorText(bSettled.reason) : null,
  };

  if (!a && !b) {
    throw aSettled.status === "rejected"
      ? aSettled.reason
      : new Error("Both graders failed.");
  }

  // Independence is a property of the result, not of the plan: a fallback can
  // quietly put both graders on one provider. Ask a third model from a
  // different provider before accepting that.
  if (a && b && a.meta.provider === b.meta.provider) {
    try {
      const third = await client.json({
        stage: "grade_b",
        system: prompt.system,
        user: prompt.user,
        schema: gradeSchema,
        temperature: 0.2,
        context: { ...context, languageCode: input.language.code },
        forceModel: independentModelForProvider(a.meta.provider, [a.meta.model]),
        disallowProviders: [a.meta.provider],
        validate: (data) => coverage(input.answers.map((answer) => answer.label), data.items),
      });
      b = third;
      metas.push(third.meta);
      failures.b = null;
    } catch (error) {
      failures.b = `Provider independence retry failed: ${errorText(error)}`;
      b = null;
    }
  }

  const aByLabel = new Map((a?.data.items ?? []).map((item) => [item.label, item]));
  const bByLabel = new Map((b?.data.items ?? []).map((item) => [item.label, item]));

  const items: GradedPoint[] = input.answers.map((answer) => {
    const graderA = aByLabel.get(answer.label) ?? null;
    const graderB = bByLabel.get(answer.label) ?? null;
    const decision = finalVerdict(graderA?.verdict, graderB?.verdict);
    const misunderstanding =
      decision.verdict === "understood"
        ? null
        : (graderA?.misunderstanding || graderB?.misunderstanding || decision.note || "No clear answer to judge.");
    return {
      label: answer.label,
      finalVerdict: decision.verdict,
      summary: misunderstanding,
      answerEnglish: graderA?.answer_english || graderB?.answer_english || null,
      evidenceQuote: graderA?.evidence_quote || graderB?.evidence_quote || null,
      graderA,
      graderB,
    };
  });

  return {
    items,
    metas,
    providers: { a: a?.meta.provider ?? null, b: b?.meta.provider ?? null },
    failures,
  };
}

export type SimulatedAnswer = {
  label: string;
  answerNative: string;
};

export async function simulateWorker(input: {
  worker: PromptWorker;
  points: readonly (PromptPoint & { text_native: string; question_native: string })[];
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<{ answers: SimulatedAnswer[]; meta: StageMeta }> {
  const client = input.client ?? defaultAiClient();
  const prompt = simulatePrompt(input.worker, input.points);
  const result = await client.json({
    stage: "simulate",
    system: prompt.system,
    user: prompt.user,
    schema: simulateSchema,
    temperature: 0.7,
    context: input.context,
    validate: (data) => coverage(input.points.map((point) => point.label), data.answers),
  });
  return {
    answers: result.data.answers.map((answer) => ({
      label: answer.label,
      answerNative: answer.answer_native,
    })),
    meta: result.meta,
  };
}

export async function clarifyPoint(input: {
  language: LanguageInfo;
  point: PromptPoint;
  workerAnswer: string;
  misunderstanding: string;
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<{ clarification: ClarifyOutput; meta: StageMeta }> {
  const client = input.client ?? defaultAiClient();
  const prompt = clarifyPrompt(input);
  const result = await client.json({
    stage: "clarify",
    system: prompt.system,
    user: prompt.user,
    schema: clarifySchema,
    temperature: 0.2,
    context: { ...input.context, languageCode: input.language.code },
  });
  return { clarification: result.data, meta: result.meta };
}

export async function suggestPhrasing(input: {
  language: LanguageInfo;
  stats: unknown;
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<{ suggestions: SuggestOutput["suggestions"]; meta: StageMeta }> {
  const client = input.client ?? defaultAiClient();
  const prompt = suggestPrompt(input);
  const result = await client.json({
    stage: "suggest",
    system: prompt.system,
    user: prompt.user,
    schema: suggestSchema,
    temperature: 0.2,
    context: { ...input.context, languageCode: input.language.code },
    maxOutputTokens: 900,
  });
  return { suggestions: result.data.suggestions, meta: result.meta };
}

export async function translateAllLanguages(input: {
  languageCodes: readonly string[];
  points: readonly PromptPoint[];
  client?: AiClient;
  context?: { crewId?: string | null; briefId?: string | null; skipCache?: boolean };
}): Promise<{
  results: TranslateResult[];
  failures: { languageCode: string; error: AiError }[];
}> {
  const client = input.client ?? defaultAiClient();
  const languages = input.languageCodes
    .map((code) => languageByCode(code))
    .filter((language): language is LanguageInfo => Boolean(language));

  const settled = await Promise.allSettled(
    languages.map((language) => translatePoints(language, input.points, { client, context: input.context })),
  );

  const results: TranslateResult[] = [];
  const failures: { languageCode: string; error: AiError }[] = [];
  settled.forEach((outcome, index) => {
    const language = languages[index];
    if (!language) return;
    if (outcome.status === "fulfilled") {
      results.push(outcome.value);
    } else {
      failures.push({
        languageCode: language.code,
        error: outcome.reason as AiError,
      });
    }
  });
  return { results, failures };
}

function coverage(expected: readonly string[], items: readonly { label: string }[]): string | null {
  const expectedSet = new Set(expected);
  const seen = new Set<string>();
  for (const item of items) {
    if (!expectedSet.has(item.label)) return `unexpected label ${item.label}`;
    if (seen.has(item.label)) return `duplicate label ${item.label}`;
    seen.add(item.label);
  }
  const missing = [...expectedSet].filter((label) => !seen.has(label));
  if (missing.length > 0) return `missing labels: ${missing.join(", ")}`;
  return null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type { StageName };
