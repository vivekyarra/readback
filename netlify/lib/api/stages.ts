import type { BriefStateDTO, StageFailureDTO } from "../../../shared/api";
import type { DriftVerdictName } from "../../../shared/verdict";
import { isSeriousDrift } from "../../../shared/verdict";
import { languageByCode } from "../../../shared/languages";
import type { AiClient } from "../ai/client";
import { isAiError } from "../ai/types";
import type { TranslationItem } from "../ai/schemas";
import { dbAiStore } from "../ai/store";
import {
  defaultAiClient,
  splitInstruction,
  translateAllLanguages,
  verifyLanguage,
  type VerifyLanguageResult,
} from "../ai/stages";
import { newAccessToken } from "../auth";
import { many, query, scalar, withTransaction } from "../db";
import { appendEvent } from "../events";
import { conflict, unprocessable, unavailable } from "../errors";
import { claimStage } from "./claim";
import { requireBrief } from "./context";
import type { BriefRow, CrewRow } from "./context";
import type { BriefLanguage } from "./state";
import { briefLanguages, loadBriefState } from "./state";

export type ApiDeps = { ai?: AiClient };

type PointRecord = {
  id: string;
  ord: number;
  label: string;
  text: string;
  critical: boolean;
  key_terms: string[];
  check_question: string;
  expected_answer: string;
  common_misreadings: string[];
};

type CurrentTranslation = {
  id: string;
  attempt: number;
  label: string;
  point_id: string;
  language_code: string;
  text_native: string;
  question_native: string;
  drift_verdict: DriftVerdictName | null;
};

function aiClient(deps: ApiDeps): AiClient {
  return deps.ai ?? defaultAiClient();
}

async function pointsFor(briefId: string): Promise<PointRecord[]> {
  const rows = await many<{
    id: string;
    ord: number;
    label: string;
    text: string;
    critical: boolean;
    key_terms: string[] | null;
    check_question: string;
    expected_answer: string;
    common_misreadings: unknown;
  }>(
    `SELECT id, ord, label, text, critical, key_terms, check_question, expected_answer,
            common_misreadings
     FROM points WHERE brief_id = $1 ORDER BY ord ASC`,
    [briefId],
  );
  return rows.map((row) => ({
    ...row,
    key_terms: row.key_terms ?? [],
    common_misreadings: Array.isArray(row.common_misreadings) ? (row.common_misreadings as string[]) : [],
  }));
}

function promptPoints(points: readonly PointRecord[]) {
  return points.map((point) => ({
    label: point.label,
    text: point.text,
    critical: point.critical,
    key_terms: point.key_terms,
    check_question: point.check_question,
    expected_answer: point.expected_answer,
    common_misreadings: point.common_misreadings,
  }));
}

async function currentTranslations(briefId: string): Promise<CurrentTranslation[]> {
  return many<CurrentTranslation>(
    `SELECT t.id, t.attempt, p.label, t.point_id, t.language_code, t.text_native,
            t.question_native, t.drift_verdict
     FROM translations t
     JOIN points p ON p.id = t.point_id
     WHERE p.brief_id = $1 AND t.is_current
     ORDER BY p.ord ASC, t.language_code ASC`,
    [briefId],
  );
}

async function mustState(briefId: string, failures: StageFailureDTO[] = []): Promise<BriefStateDTO> {
  const state = await loadBriefState(briefId, failures);
  if (!state) throw conflict("That briefing disappeared while the stage was running.", "brief_missing");
  return state;
}

function failureFor(stage: string, languageCode: string | null, error: unknown): StageFailureDTO {
  return {
    stage,
    languageCode,
    message: failureMessage(stage, languageCode, error),
  };
}

function failureMessage(stage: string, languageCode: string | null, error: unknown): string {
  const scope = languageCode ? ` (${languageCode})` : "";
  if (isAiError(error)) {
    switch (error.code) {
      case "credit_guard":
        return `Live AI for ${stage}${scope} is paused by the credit guard. Show the recorded run or raise the cap.`;
      case "missing_gateway_env":
        return `AI Gateway is not configured, so ${stage}${scope} could not run. Show the recorded run instead.`;
      case "timeout":
        return `The model timed out during ${stage}${scope}. Retry the stage.`;
      case "schema":
      case "invalid_json":
      case "empty_response":
        return `The model returned an unusable result for ${stage}${scope}. Retry the stage.`;
      case "rate_limited":
        return `The gateway rate-limited ${stage}${scope}. Wait a moment and retry.`;
      default:
        return `${capitalize(stage)}${scope} failed at the model gateway. Retry the stage.`;
    }
  }
  const detail = error instanceof Error ? error.message : String(error);
  return `${capitalize(stage)}${scope} failed: ${detail}`;
}

function capitalize(value: string): string {
  return value.length === 0 ? value : value[0]?.toUpperCase() + value.slice(1);
}

async function markFailed(briefId: string, message: string): Promise<void> {
  await query(
    "UPDATE briefs SET status = 'failed', error = $2 WHERE id = $1 AND status <> 'sent'",
    [briefId, message],
  );
}

async function refreshStatus(briefId: string, status: string): Promise<void> {
  await query(
    "UPDATE briefs SET status = $2, error = NULL WHERE id = $1 AND status <> 'sent'",
    [briefId, status],
  );
}

export async function splitStage(
  request: Request,
  briefId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const { brief } = await requireBrief(request, briefId);
  const existing = await scalar<number>("SELECT count(*)::int FROM points WHERE brief_id = $1", [briefId]);
  if ((existing ?? 0) > 0) return mustState(briefId);
  if (brief.source === "recorded") {
    throw conflict("This briefing already holds the recorded run.", "recorded_brief");
  }

  const claim = await claimStage(briefId, "split");
  try {
    let result;
    try {
      result = await splitInstruction(brief.original_text, aiClient(deps), {
        crewId: brief.crew_id,
        briefId,
      });
    } catch (error) {
      const failure = failureFor("split", null, error);
      await markFailed(briefId, failure.message);
      throw unavailable(
        failure.message,
        "stage_failed",
        "The instruction is saved. Retry the split, or show the recorded run.",
      );
    }

    if (result.kind === "not_instruction") {
      await query(
        "UPDATE briefs SET status = 'draft', error = $2 WHERE id = $1 AND status <> 'sent'",
        [
          briefId,
          "That does not look like a work instruction. Write a short instruction your crew must follow.",
        ],
      );
      throw unprocessable(
        "That does not look like a work instruction.",
        "not_an_instruction",
        "Try a short instruction with an action, a place, or a safety rule.",
      );
    }

    await withTransaction(async (tx) => {
      for (const [index, point] of result.points.entries()) {
        await tx.query(
          `INSERT INTO points
             (brief_id, ord, label, text, critical, key_terms, check_question,
              expected_answer, common_misreadings)
           VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9::jsonb)`,
          [
            briefId,
            index + 1,
            `P${index + 1}`,
            point.text,
            point.critical,
            point.key_terms,
            point.check_question,
            point.expected_answer,
            JSON.stringify(point.common_misreadings),
          ],
        );
      }
      await tx.query(
        `UPDATE briefs SET status = 'split_done', ambiguities = $2::jsonb, error = NULL
         WHERE id = $1`,
        [briefId, JSON.stringify(result.ambiguities)],
      );
      await appendEvent(tx, {
        crewId: brief.crew_id,
        briefId,
        actor: "ai",
        type: "points_split",
        payload: {
          points: result.points.length,
          labels: result.points.map((point) => point.label),
          model: result.meta.model,
          cached: result.meta.cached,
        },
      });
      for (const ambiguity of result.ambiguities) {
        await appendEvent(tx, {
          crewId: brief.crew_id,
          briefId,
          actor: "ai",
          type: "ambiguity_flagged",
          payload: { phrase: ambiguity.phrase, question: ambiguity.question_to_supervisor },
        });
      }
    });

    return mustState(briefId);
  } finally {
    await claim.release();
  }
}

export async function translateStage(
  request: Request,
  briefId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const { crew, brief } = await requireBrief(request, briefId);
  return translateBrief(crew, brief, deps);
}

/**
 * Translate every crew language that is still missing a current translation.
 * Exposed at brief level so the judge slot can trigger it from the worker page,
 * where there is no supervisor token but the delivery is already authenticated.
 */
export async function translateBrief(
  crew: CrewRow,
  brief: BriefRow,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const briefId = brief.id;
  const points = await pointsFor(briefId);
  if (points.length === 0) {
    throw conflict("Split the instruction before translating it.", "split_required");
  }
  const languages = await briefLanguages(crew.id, briefId);
  if (languages.length === 0) {
    throw conflict("Add at least one worker language before translating.", "languages_required");
  }

  const current = await currentTranslations(briefId);
  const currentByLanguage = new Map<string, CurrentTranslation[]>();
  for (const row of current) {
    const list = currentByLanguage.get(row.language_code) ?? [];
    list.push(row);
    currentByLanguage.set(row.language_code, list);
  }

  const missing = languages.filter(
    (language) => (currentByLanguage.get(language.code)?.length ?? 0) < points.length,
  );
  if (missing.length === 0) {
    if (brief.status === "draft" || brief.status === "split_done" || brief.status === "failed") {
      await refreshStatus(briefId, "translated");
    }
    return mustState(briefId);
  }

  const claim = await claimStage(briefId, "translate");
  try {
    let result;
    try {
      result = await translateAllLanguages({
        languageCodes: missing.map((language) => language.code),
        points: promptPoints(points),
        client: aiClient(deps),
        context: { crewId: crew.id, briefId },
      });
    } catch (error) {
      const failure = failureFor("translate", null, error);
      await markFailed(briefId, failure.message);
      throw unavailable(failure.message, "stage_failed", "Retry the translate stage.");
    }

    for (const translation of result.results) {
      await saveTranslations({
        crewId: crew.id,
        briefId,
        languageCode: translation.languageCode,
        items: translation.items,
        points,
        cached: translation.meta.cached,
      });
    }

    const failures: StageFailureDTO[] = result.failures.map((failure) =>
      failureFor("translate", failure.languageCode, failure.error),
    );
    if (failures.length > 0) {
      await markFailed(briefId, failures.map((failure) => failure.message).join(" "));
      return mustState(briefId, failures);
    }

    await refreshStatus(briefId, "translated");
    return mustState(briefId);
  } finally {
    await claim.release();
  }
}

// (language mapping is explicit on every translation row)

async function saveTranslations(input: {
  crewId: string;
  briefId: string;
  languageCode: string;
  items: readonly TranslationItem[];
  points: readonly PointRecord[];
  cached: boolean;
}): Promise<void> {
  const byLabel = new Map(input.points.map((point) => [point.label, point]));
  await withTransaction(async (tx) => {
    await tx.query(
      `UPDATE translations SET is_current = false
       WHERE language_code = $2
         AND point_id = ANY($1::uuid[])
         AND is_current`,
      [input.points.map((point) => point.id), input.languageCode],
    );
    for (const item of input.items) {
      const point = byLabel.get(item.label);
      if (!point) continue;
      await tx.query(
        `INSERT INTO translations
           (point_id, language_code, attempt, text_native, question_native, is_current, created_at)
         VALUES ($1, $2, 1, $3, $4, true, now())
         ON CONFLICT (point_id, language_code, attempt) DO UPDATE
           SET text_native = EXCLUDED.text_native,
               question_native = EXCLUDED.question_native,
               text_back = NULL,
               question_back = NULL,
               drift_verdict = NULL,
               drift_note = NULL,
               is_current = true,
               created_at = now()`,
        [point.id, input.languageCode, item.text_native, item.question_native],
      );
    }
    await appendEvent(tx, {
      crewId: input.crewId,
      briefId: input.briefId,
      actor: "ai",
      type: "translated",
      payload: {
        languageCode: input.languageCode,
        points: input.items.length,
        cached: input.cached,
      },
    });
  });
}

export async function verifyStage(
  request: Request,
  briefId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const { crew, brief } = await requireBrief(request, briefId);
  return verifyBrief(crew, brief, deps);
}

/** Verify every translated language that still has an unverified or missing point. */
export async function verifyBrief(
  crew: CrewRow,
  brief: BriefRow,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const briefId = brief.id;
  const points = await pointsFor(briefId);
  if (points.length === 0) {
    throw conflict("Split and translate the instruction before verifying it.", "split_required");
  }
  const languages = await briefLanguages(crew.id, briefId);
  const current = await currentTranslations(briefId);
  const translatedCodes = new Set(
    (await many<{ language_code: string }>(
      `SELECT DISTINCT t.language_code
       FROM translations t JOIN points p ON p.id = t.point_id
       WHERE p.brief_id = $1 AND t.is_current`,
      [briefId],
    )).map((row) => row.language_code),
  );
  const missingTranslation = languages.filter((language) => !translatedCodes.has(language.code));
  if (missingTranslation.length > 0) {
    throw conflict(
      "Translate every crew language before verifying.",
      "translate_required",
      `Missing: ${missingTranslation.map((language) => language.name).join(", ")}.`,
    );
  }

  const currentByLanguage = new Map<string, CurrentTranslation[]>();
  for (const row of current) {
    const list = currentByLanguage.get(row.language_code) ?? [];
    list.push(row);
    currentByLanguage.set(row.language_code, list);
  }

  const needsVerification = languages.filter((language) => {
    const rows = currentByLanguage.get(language.code) ?? [];
    return rows.length < points.length || rows.some((row) => row.drift_verdict === null);
  });

  if (needsVerification.length === 0) {
    return mustState(briefId);
  }

  const claim = await claimStage(briefId, "verify");
  let failures: StageFailureDTO[] = [];
  try {
    const outcomes = await Promise.allSettled(
      needsVerification.map((language) =>
        verifyOne({
          crewId: crew.id,
          briefId,
          language,
          points,
          translations: currentByLanguage.get(language.code) ?? [],
          client: aiClient(deps),
        }),
      ),
    );

    failures = outcomes.flatMap((outcome, index) => {
      if (outcome.status === "fulfilled") return [];
      const language = needsVerification[index];
      return [failureFor("verify", language?.code ?? null, outcome.reason)];
    });

    const status = await recomputeVerifyStatus(briefId, crew.id);
    if (failures.length > 0) {
      await markFailed(briefId, failures.map((failure) => failure.message).join(" "));
    } else {
      await refreshStatus(briefId, status);
    }
    return mustState(briefId, failures);
  } finally {
    await claim.release();
  }
}

async function verifyOne(input: {
  crewId: string;
  briefId: string;
  language: BriefLanguage;
  points: readonly PointRecord[];
  translations: readonly CurrentTranslation[];
  client: AiClient;
}): Promise<VerifyLanguageResult> {
  if (input.translations.length !== input.points.length) {
    throw new Error(`Incomplete translation set for ${input.language.name}.`);
  }

  let translatorProvider = null;
  try {
    translatorProvider = await dbAiStore.lastProviderForLanguage(
      input.briefId,
      "translate",
      input.language.code,
    );
  } catch {
    // Provider independence is still enforced inside verifyLanguage; a missing
    // telemetry row should not block verification.
  }

  const translations: TranslationItem[] = input.translations.map((row) => ({
    label: row.label,
    text_native: row.text_native,
    question_native: row.question_native,
  }));

  const result = await verifyLanguage({
    language: input.language,
    points: promptPoints(input.points),
    translations,
    translatorProvider,
    client: input.client,
    context: { crewId: input.crewId, briefId: input.briefId },
  });

  await persistVerification(
    {
      crewId: input.crewId,
      briefId: input.briefId,
      language: input.language,
      translations: input.translations,
    },
    result,
  );
  return result;
}

async function persistVerification(
  input: {
    crewId: string;
    briefId: string;
    language: BriefLanguage;
    translations: readonly CurrentTranslation[];
  },
  result: VerifyLanguageResult,
): Promise<void> {
  const rowByLabel = new Map(input.translations.map((row) => [row.label, row]));
  const firstBackByLabel = new Map(result.first.backs.map((item) => [item.label, item]));
  const firstCompareByLabel = new Map(result.first.compares.map((item) => [item.label, item]));
  const retryTranslationByLabel = new Map(
    (result.retry?.translations ?? []).map((item) => [item.label, item]),
  );
  const retryBackByLabel = new Map((result.retry?.backs ?? []).map((item) => [item.label, item]));
  const retryCompareByLabel = new Map(
    (result.retry?.compares ?? []).map((item) => [item.label, item]),
  );

  await withTransaction(async (tx) => {
    for (const row of input.translations) {
      const back = firstBackByLabel.get(row.label);
      const compare = firstCompareByLabel.get(row.label);
      await tx.query(
        `UPDATE translations
         SET text_back = $2, question_back = $3, drift_verdict = $4, drift_note = $5
         WHERE id = $1`,
        [
          row.id,
          back?.text_back ?? null,
          back?.question_back ?? null,
          compare?.verdict ?? null,
          compare?.note ?? null,
        ],
      );
    }

    if (result.retry && !result.retry.failed) {
      for (const label of result.retry.labels) {
        const oldRow = rowByLabel.get(label);
        const retry = retryTranslationByLabel.get(label);
        if (!oldRow || !retry) continue;
        const back = retryBackByLabel.get(label);
        const compare = retryCompareByLabel.get(label);
        const attempt = Math.min(5, oldRow.attempt + 1);
        await tx.query("UPDATE translations SET is_current = false WHERE id = $1", [oldRow.id]);
        await tx.query(
          `INSERT INTO translations
             (point_id, language_code, attempt, text_native, question_native,
              text_back, question_back, drift_verdict, drift_note, is_current, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, now())
           ON CONFLICT (point_id, language_code, attempt) DO UPDATE
             SET text_native = EXCLUDED.text_native,
                 question_native = EXCLUDED.question_native,
                 text_back = EXCLUDED.text_back,
                 question_back = EXCLUDED.question_back,
                 drift_verdict = EXCLUDED.drift_verdict,
                 drift_note = EXCLUDED.drift_note,
                 is_current = true,
                 created_at = now()`,
          [
            oldRow.point_id,
            input.language.code,
            attempt,
            retry.text_native,
            retry.question_native,
            back?.text_back ?? null,
            back?.question_back ?? null,
            compare?.verdict ?? null,
            compare?.note ?? null,
          ],
        );
      }
    }

    const firstSerious = result.first.compares.filter((item) => isSeriousDrift(item.verdict));
    if (firstSerious.length > 0) {
      await appendEvent(tx, {
        crewId: input.crewId,
        briefId: input.briefId,
        actor: "ai",
        type: "drift_detected",
        payload: {
          languageCode: input.language.code,
          points: firstSerious.map((item) => ({
            label: item.label,
            verdict: item.verdict,
            note: item.note,
          })),
        },
      });
    }
    if (result.retry && !result.retry.failed) {
      await appendEvent(tx, {
        crewId: input.crewId,
        briefId: input.briefId,
        actor: "ai",
        type: "translation_retried",
        payload: { languageCode: input.language.code, labels: result.retry.labels },
      });
    }
    await appendEvent(tx, {
      crewId: input.crewId,
      briefId: input.briefId,
      actor: "ai",
      type: "translation_verified",
      payload: {
        languageCode: input.language.code,
        action: result.action,
        seriousLabels: result.seriousLabels,
        retried: Boolean(result.retry && !result.retry.failed),
      },
    });
  });
}

async function recomputeVerifyStatus(
  briefId: string,
  crewId: string,
): Promise<"verified" | "needs_approval" | "failed"> {
  const expected = await many<{ language_code: string }>(
    `SELECT DISTINCT language_code FROM workers
     WHERE crew_id = $1 AND language_code IS NOT NULL`,
    [crewId],
  );
  const rows = await many<{
    language_code: string;
    drift_verdict: DriftVerdictName | null;
    critical: boolean;
  }>(
    `SELECT t.language_code, t.drift_verdict, p.critical
     FROM translations t
     JOIN points p ON p.id = t.point_id
     WHERE p.brief_id = $1 AND t.is_current`,
    [briefId],
  );
  const approvals = new Set(
    (
      await many<{ language_code: string }>(
        "SELECT language_code FROM translation_approvals WHERE brief_id = $1",
        [briefId],
      )
    ).map((row) => row.language_code),
  );

  if (expected.length === 0) return "failed";
  let failed = false;
  let needsApproval = false;
  for (const language of expected) {
    const languageRows = rows.filter((row) => row.language_code === language.language_code);
    if (languageRows.length === 0) {
      failed = true;
      continue;
    }
    if (languageRows.some((row) => row.drift_verdict === null)) {
      failed = true;
    }
    if (
      !approvals.has(language.language_code) &&
      languageRows.some(
        (row) =>
          row.critical &&
          row.drift_verdict !== null &&
          isSeriousDrift(row.drift_verdict),
      )
    ) {
      needsApproval = true;
    }
  }
  if (failed) return "failed";
  return needsApproval ? "needs_approval" : "verified";
}

export async function approveStage(
  request: Request,
  briefId: string,
  languageCode: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  void deps;
  const { crew, brief } = await requireBrief(request, briefId);
  const language = languageByCodeOrThrow(languageCode);

  const rows = await many<{
    drift_verdict: DriftVerdictName | null;
    critical: boolean;
    label: string;
  }>(
    `SELECT t.drift_verdict, p.critical, p.label
     FROM translations t
     JOIN points p ON p.id = t.point_id
     WHERE p.brief_id = $1 AND t.language_code = $2 AND t.is_current`,
    [briefId, language.code],
  );
  if (rows.length === 0) {
    throw conflict("That language has not been translated yet.", "translate_required");
  }
  const serious = rows.filter(
    (row) => row.drift_verdict !== null && isSeriousDrift(row.drift_verdict),
  );
  if (serious.length === 0) {
    throw conflict("That language has no unresolved drift to approve.", "nothing_to_approve");
  }

  await withTransaction(async (tx) => {
    const inserted = await tx.query(
      `INSERT INTO translation_approvals (brief_id, language_code)
       VALUES ($1, $2)
       ON CONFLICT (brief_id, language_code) DO NOTHING
       RETURNING language_code`,
      [briefId, language.code],
    );
    if ((inserted.rowCount ?? 0) > 0) {
      await appendEvent(tx, {
        crewId: brief.crew_id,
        briefId,
        actor: "supervisor",
        type: "translation_approved_unverified",
        payload: {
          languageCode: language.code,
          labels: serious.map((row) => row.label),
          note: "Supervisor approved a translation that still showed drift.",
        },
      });
    }
  });

  if (brief.status !== "sent") {
    const status = await recomputeVerifyStatus(briefId, crew.id);
    await refreshStatus(briefId, status);
  }
  return mustState(briefId);
}

function languageByCodeOrThrow(code: string): BriefLanguage {
  const language = briefLanguagesForCode(code);
  if (!language) {
    throw conflict("That language is not one of Readback's supported languages.", "unknown_language");
  }
  return language;
}

function briefLanguagesForCode(code: string): BriefLanguage | null {
  const info = languageByCode(code);
  return info ?? null;
}

export async function sendStage(
  request: Request,
  briefId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  void deps;
  const { crew, brief } = await requireBrief(request, briefId);
  const existingDeliveries = await scalar<number>(
    "SELECT count(*)::int FROM deliveries WHERE brief_id = $1",
    [briefId],
  );
  if ((existingDeliveries ?? 0) > 0) return mustState(briefId);

  const points = await scalar<number>("SELECT count(*)::int FROM points WHERE brief_id = $1", [briefId]);
  if ((points ?? 0) === 0) {
    throw conflict("Split the instruction before sending it.", "split_required");
  }
  if (brief.status === "needs_approval") {
    throw conflict(
      "A critical translation still needs your approval before sending.",
      "needs_approval",
      "Approve the flagged language or edit the instruction.",
    );
  }
  if (brief.status !== "verified") {
    throw conflict(
      "Verify the translations before sending the briefing.",
      "verify_required",
      brief.status === "failed" ? "Retry the failed stage first." : undefined,
    );
  }

  const claim = await claimStage(briefId, "send");
  try {
    const deliveries = await withTransaction(async (tx) => {
      const workers = await tx.query<{ id: string; name: string }>(
        "SELECT id, name FROM workers WHERE crew_id = $1 ORDER BY ord ASC",
        [crew.id],
      );
      const created: { workerId: string; token: string }[] = [];
      for (const worker of workers.rows) {
        const token = newAccessToken();
        const inserted = await tx.query(
          `INSERT INTO deliveries (brief_id, worker_id, access_token, status)
           VALUES ($1, $2, $3, 'sent')
           ON CONFLICT (brief_id, worker_id) DO NOTHING
           RETURNING access_token`,
          [briefId, worker.id, token],
        );
        created.push({
          workerId: worker.id,
          token: inserted.rows[0]?.access_token ?? token,
        });
      }
      await tx.query(
        `UPDATE briefs SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1`,
        [briefId],
      );
      await appendEvent(tx, {
        crewId: crew.id,
        briefId,
        actor: "supervisor",
        type: "brief_sent",
        payload: { deliveries: created.length },
      });
      return created;
    });
    void deliveries;
    return mustState(briefId);
  } finally {
    await claim.release();
  }
}
