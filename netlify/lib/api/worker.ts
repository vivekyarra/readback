import type {
  ClarificationDTO,
  DeliveryStatus,
  TranscribeResponse,
  WorkerPointDTO,
  WorkerViewDTO,
} from "../../../shared/api";
import type { LanguageInfo } from "../../../shared/languages";
import { languageByCode } from "../../../shared/languages";
import { LIMITS } from "../../../shared/constants";
import { defaultAiClient, gradeAnswerPair } from "../ai/stages";
import type { GradedPoint } from "../ai/stages";
import { isAiError, type AiError } from "../ai/types";
import { many, one, scalar, withTransaction } from "../db";
import { appendEvent } from "../events";
import { badRequest, conflict, notFound, unavailable } from "../errors";
import type { BriefRow, CrewRow } from "./context";
import { persistGrading } from "./grade";
import type { ApiDeps } from "./stages";
import { translateBrief, verifyBrief } from "./stages";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_AUDIO_BASE64 = 1_400_000;
const AUDIO_MIME = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/mpeg",
  "audio/m4a",
]);

export type DeliveryContext = {
  id: string;
  briefId: string;
  workerId: string;
  status: DeliveryStatus;
  workerName: string;
  role: string;
  languageCode: string | null;
  languageName: string | null;
  isSimulated: boolean;
  isJudgeSlot: boolean;
  simProfile: string | null;
  crewId: string;
  crewName: string;
  supervisor: string;
  briefStatus: string;
  briefSource: string;
  briefIsSeed: boolean;
  sentAt: Date | null;
};

type DeliveryRow = {
  id: string;
  brief_id: string;
  worker_id: string;
  status: DeliveryStatus;
  name: string;
  role: string;
  language_code: string | null;
  language_name: string | null;
  is_simulated: boolean;
  is_judge_slot: boolean;
  sim_profile: string | null;
  crew_id: string;
  crew_name: string;
  supervisor: string;
  brief_status: string;
  brief_source: string;
  brief_is_seed: boolean;
  sent_at: Date | null;
};

export type PointRow = {
  id: string;
  ord: number;
  label: string;
  text: string;
  critical: boolean;
  key_terms: string[];
  check_question: string;
  expected_answer: string;
  common_misreadings: unknown;
};

type TranslationRow = {
  point_id: string;
  text_native: string;
  question_native: string;
};

type AnswerRow = {
  id: string;
  point_id: string;
  round: number;
  question_text: string;
  answer_text: string;
  answer_english: string | null;
  via_voice: boolean;
  created_at: Date;
};

type ResultRow = {
  point_id: string;
  round: number;
  final_verdict: "understood" | "misunderstood" | "unclear";
  summary: string | null;
  decided_at: Date;
};

type ClarificationRow = {
  id: string;
  point_id: string;
  label: string;
  round: number;
  clarification_native: string;
  clarification_english: string;
  question_native: string;
  question_english: string;
  created_at: Date;
};

function deliveryContext(row: DeliveryRow): DeliveryContext {
  return {
    id: row.id,
    briefId: row.brief_id,
    workerId: row.worker_id,
    status: row.status,
    workerName: row.name,
    role: row.role,
    languageCode: row.language_code,
    languageName: row.language_name,
    isSimulated: row.is_simulated,
    isJudgeSlot: row.is_judge_slot,
    simProfile: row.sim_profile,
    crewId: row.crew_id,
    crewName: row.crew_name,
    supervisor: row.supervisor,
    briefStatus: row.brief_status,
    briefSource: row.brief_source,
    briefIsSeed: row.brief_is_seed,
    sentAt: row.sent_at,
  };
}

export async function loadDeliveryByToken(token: string): Promise<DeliveryContext> {
  if (!TOKEN_PATTERN.test(token)) {
    throw notFound(
      "That worker link is not valid.",
      "bad_worker_token",
    );
  }
  const row = await one<DeliveryRow>(
    `SELECT d.id, d.brief_id, d.worker_id, d.status,
            w.name, w.role, w.language_code, w.language_name, w.is_simulated,
            w.is_judge_slot, w.sim_profile,
            b.crew_id, b.status AS brief_status, b.source AS brief_source,
            b.is_seed AS brief_is_seed, b.sent_at,
            c.name AS crew_name, c.supervisor
     FROM deliveries d
     JOIN workers w ON w.id = d.worker_id
     JOIN briefs b ON b.id = d.brief_id
     JOIN crews c ON c.id = b.crew_id
     WHERE d.access_token = $1`,
    [token],
  );
  if (!row) {
    throw notFound(
      "That worker link is not valid. Ask your supervisor for a new one.",
      "bad_worker_token",
    );
  }
  return deliveryContext(row);
}

export async function loadDeliveryById(deliveryId: string): Promise<DeliveryContext> {
  const row = await one<DeliveryRow>(
    `SELECT d.id, d.brief_id, d.worker_id, d.status,
            w.name, w.role, w.language_code, w.language_name, w.is_simulated,
            w.is_judge_slot, w.sim_profile,
            b.crew_id, b.status AS brief_status, b.source AS brief_source,
            b.is_seed AS brief_is_seed, b.sent_at,
            c.name AS crew_name, c.supervisor
     FROM deliveries d
     JOIN workers w ON w.id = d.worker_id
     JOIN briefs b ON b.id = d.brief_id
     JOIN crews c ON c.id = b.crew_id
     WHERE d.id = $1`,
    [deliveryId],
  );
  if (!row) throw notFound("That delivery does not exist.", "delivery_missing");
  return deliveryContext(row);
}

export function languageFor(delivery: DeliveryContext): LanguageInfo | null {
  return delivery.languageCode ? languageByCode(delivery.languageCode) ?? null : null;
}

export async function pointsForBrief(briefId: string): Promise<PointRow[]> {
  return many<PointRow>(
    `SELECT id, ord, label, text, critical, key_terms, check_question, expected_answer,
            common_misreadings
     FROM points WHERE brief_id = $1 ORDER BY ord ASC`,
    [briefId],
  );
}

/** The round state the worker page and the answer endpoint both depend on. */
export type RoundState = {
  maxAnswerRound: number;
  pendingClarificationRound: number;
  expectedRound: number;
  awaitingAnswer: boolean;
};

export function roundState(
  answers: readonly { round: number }[],
  clarifications: readonly { round: number }[],
): RoundState {
  const maxAnswerRound = answers.reduce((max, row) => Math.max(max, row.round), 0);
  const maxClarificationRound = clarifications.reduce((max, row) => Math.max(max, row.round), 0);
  const pendingClarificationRound =
    maxClarificationRound > maxAnswerRound ? maxClarificationRound : 0;
  const expectedRound =
    pendingClarificationRound > 0 ? pendingClarificationRound : maxAnswerRound + 1;
  return {
    maxAnswerRound,
    pendingClarificationRound,
    expectedRound,
    awaitingAnswer: maxAnswerRound === 0 || pendingClarificationRound > 0,
  };
}

function latestByPoint<T extends { point_id: string; round: number }>(
  rows: readonly T[],
): Map<string, T> {
  const map = new Map<string, T>();
  for (const row of rows) {
    const existing = map.get(row.point_id);
    if (!existing || row.round > existing.round) map.set(row.point_id, row);
  }
  return map;
}

export async function buildWorkerView(
  delivery: DeliveryContext,
  options: { markOpened?: boolean } = {},
): Promise<WorkerViewDTO> {
  if (options.markOpened && delivery.status === "sent") {
    await withTransaction(async (tx) => {
      const updated = await tx.query(
        `UPDATE deliveries
         SET status = 'opened', opened_at = coalesce(opened_at, now())
         WHERE id = $1 AND status = 'sent'
         RETURNING id`,
        [delivery.id],
      );
      if ((updated.rowCount ?? 0) > 0) {
        await appendEvent(tx, {
          crewId: delivery.crewId,
          briefId: delivery.briefId,
          workerId: delivery.workerId,
          actor: "worker",
          type: "delivery_opened",
          payload: { worker: delivery.workerName },
        });
        delivery.status = "opened";
      }
    });
  }

  const language = languageFor(delivery);
  const [points, translations, answers, results, clarificationRows] = await Promise.all([
    pointsForBrief(delivery.briefId),
    language
      ? many<TranslationRow>(
          `SELECT t.point_id, t.text_native, t.question_native
           FROM translations t
           JOIN points p ON p.id = t.point_id
           WHERE p.brief_id = $1 AND t.language_code = $2 AND t.is_current`,
          [delivery.briefId, language.code],
        )
      : Promise.resolve([] as TranslationRow[]),
    many<AnswerRow>(
      `SELECT id, point_id, round, question_text, answer_text, answer_english, via_voice, created_at
       FROM answers WHERE delivery_id = $1 ORDER BY round ASC`,
      [delivery.id],
    ),
    many<ResultRow>(
      `SELECT point_id, round, final_verdict, summary, decided_at
       FROM point_results WHERE delivery_id = $1 ORDER BY round ASC`,
      [delivery.id],
    ),
    many<ClarificationRow>(
      `SELECT c.id, c.point_id, p.label, c.round, c.clarification_native,
              c.clarification_english, c.question_native, c.question_english, c.created_at
       FROM clarifications c
       JOIN points p ON p.id = c.point_id
       WHERE c.delivery_id = $1
       ORDER BY c.round ASC`,
      [delivery.id],
    ),
  ]);

  const round = roundState(answers, clarificationRows);
  const translationByPoint = new Map(translations.map((row) => [row.point_id, row]));
  const latestAnswer = latestByPoint(answers);
  const latestResult = latestByPoint(results);
  const activeClarifications = new Map(
    clarificationRows
      .filter((row) => row.round === round.pendingClarificationRound)
      .map((row) => [row.point_id, row]),
  );

  const workerPoints: WorkerPointDTO[] = points.map((point) => {
    const translation = translationByPoint.get(point.id);
    const clarification = activeClarifications.get(point.id);
    const answer = latestAnswer.get(point.id);
    const result = latestResult.get(point.id);

    if (clarification) {
      return {
        pointId: point.id,
        label: point.label,
        textNative: translation?.text_native ?? point.text,
        questionNative: clarification.question_native,
        critical: point.critical,
        round: clarification.round,
        answered: false,
        answerText: null,
        clarificationId: clarification.id,
        understood: result?.final_verdict === "understood",
      };
    }
    if (answer) {
      return {
        pointId: point.id,
        label: point.label,
        textNative: translation?.text_native ?? point.text,
        questionNative: answer.question_text,
        critical: point.critical,
        round: answer.round,
        answered: true,
        answerText: answer.answer_text,
        clarificationId: null,
        understood: result?.final_verdict === "understood",
      };
    }
    return {
      pointId: point.id,
      label: point.label,
      textNative: translation?.text_native ?? point.text,
      questionNative: translation?.question_native ?? point.check_question,
      critical: point.critical,
      round: round.expectedRound,
      answered: false,
      answerText: null,
      clarificationId: null,
      understood: result?.final_verdict === "understood",
    };
  });

  const allUnderstood =
    points.length > 0 &&
    points.every((point) => latestResult.get(point.id)?.final_verdict === "understood");
  const gradedPoints = round.maxAnswerRound > 0
    ? results.filter((row) => row.round === round.maxAnswerRound).length
    : 0;
  const checking =
    round.maxAnswerRound > 0 &&
    round.pendingClarificationRound === 0 &&
    gradedPoints < points.length;

  const clarifications: ClarificationDTO[] = clarificationRows.map((row) => ({
    id: row.id,
    deliveryId: delivery.id,
    workerId: delivery.workerId,
    workerName: delivery.workerName,
    pointId: row.point_id,
    label: row.label,
    round: row.round,
    clarificationNative: row.clarification_native,
    clarificationEnglish: row.clarification_english,
    questionNative: row.question_native,
    questionEnglish: row.question_english,
    createdAt: row.created_at.toISOString(),
  }));

  return {
    crew: { id: delivery.crewId, name: delivery.crewName, supervisor: delivery.supervisor },
    briefId: delivery.briefId,
    deliveryId: delivery.id,
    workerId: delivery.workerId,
    workerName: delivery.workerName,
    role: delivery.role,
    language: language
      ? {
          code: language.code,
          name: language.name,
          nativeName: language.nativeName,
          dir: language.dir,
          speech: language.speech,
        }
      : null,
    canChooseLanguage:
      delivery.isJudgeSlot && delivery.languageCode === null && delivery.briefSource !== "recorded",
    status: delivery.status,
    round: round.awaitingAnswer ? round.expectedRound : round.maxAnswerRound,
    points: workerPoints,
    clarifications,
    allUnderstood,
    pendingClarification: round.pendingClarificationRound > 0,
    checking,
    recorded: delivery.briefSource === "recorded",
    sentAt: delivery.sentAt ? delivery.sentAt.toISOString() : null,
  };
}

export async function workerViewByToken(
  token: string,
  options: { markOpened?: boolean } = {},
): Promise<WorkerViewDTO> {
  const delivery = await loadDeliveryByToken(token);
  return buildWorkerView(delivery, options);
}

export async function chooseLanguage(
  token: string,
  languageCode: string,
  deps: ApiDeps = {},
): Promise<WorkerViewDTO> {
  const delivery = await loadDeliveryByToken(token);
  if (delivery.briefSource === "recorded") {
    throw conflict(
      "This is a recorded run. Start a live briefing to answer as a worker.",
      "recorded_locked",
    );
  }
  if (!delivery.isJudgeSlot) {
    throw conflict(
      "This worker already has a language.",
      "not_judge_slot",
    );
  }
  if (delivery.languageCode !== null) {
    throw conflict(
      "Your language is already set for this shift.",
      "language_already_chosen",
    );
  }
  const language = languageByCode(languageCode);
  if (!language) {
    throw badRequest("That language is not supported yet.", "unknown_language");
  }

  await withTransaction(async (tx) => {
    await tx.query(
      "UPDATE workers SET language_code = $2, language_name = $3 WHERE id = $1",
      [delivery.workerId, language.code, language.name],
    );
    await appendEvent(tx, {
      crewId: delivery.crewId,
      briefId: delivery.briefId,
      workerId: delivery.workerId,
      actor: "worker",
      type: "delivery_opened",
      payload: { language: language.code, judgeSlot: true },
    });
  });
  delivery.languageCode = language.code;
  delivery.languageName = language.name;

  const { crew, brief } = await briefContext(delivery);
  let verified;
  try {
    await translateBrief(crew, brief, deps);
    verified = await verifyBrief(crew, brief, deps);
  } catch (error) {
    // Roll the choice back so a gateway failure does not strand the judge slot
    // with a language that has no usable translation.
    await withTransaction(async (tx) => {
      await tx.query(
        "UPDATE workers SET language_code = NULL, language_name = NULL WHERE id = $1",
        [delivery.workerId],
      );
    });
    throw translateFailure(error, language);
  }

  const languageState = verified.languages.find((item) => item.code === language.code);
  if (!languageState || languageState.status === "pending" || languageState.total === 0) {
    const failure = verified.failures[0]?.message ?? "The translation did not complete.";
    throw unavailable(
      failure,
      "translate_failed",
      "Try the spoken version, or ask your supervisor to check the briefing.",
    );
  }
  return buildWorkerView(delivery);
}

function translateFailure(error: unknown, language: LanguageInfo): Error {
  if (isAiError(error)) {
    const ai = error as AiError;
    return unavailable(
      `${language.name} translation could not be completed right now.`,
      ai.code === "credit_guard" ? "credit_guard" : "translate_failed",
      "Try another language, or ask your supervisor to start the briefing again.",
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function briefContext(delivery: DeliveryContext): Promise<{ crew: CrewRow; brief: BriefRow }> {
  const row = await one<
    CrewRow & {
      brief_original_text: string;
      brief_ambiguities: unknown;
      brief_error: string | null;
      brief_created_at: Date;
      brief_status_value: string;
      brief_is_seed: boolean;
      brief_source: string;
      brief_sent_at: Date | null;
    }
  >(
    `SELECT c.id, c.name, c.site_type, c.supervisor, c.owner_token, c.is_template, c.created_at,
            b.original_text AS brief_original_text, b.ambiguities AS brief_ambiguities,
            b.error AS brief_error, b.created_at AS brief_created_at,
            b.status::text AS brief_status_value, b.is_seed AS brief_is_seed,
            b.source AS brief_source, b.sent_at AS brief_sent_at
     FROM crews c JOIN briefs b ON b.crew_id = c.id
     WHERE b.id = $1`,
    [delivery.briefId],
  );
  if (!row) throw notFound("That briefing does not exist.", "brief_missing");
  const crew: CrewRow = {
    id: row.id,
    name: row.name,
    site_type: row.site_type,
    supervisor: row.supervisor,
    owner_token: row.owner_token,
    is_template: row.is_template,
    created_at: row.created_at,
  };
  const brief: BriefRow = {
    id: delivery.briefId,
    crew_id: row.id,
    original_text: row.brief_original_text,
    status: row.brief_status_value,
    is_seed: row.brief_is_seed,
    source: row.brief_source,
    ambiguities: row.brief_ambiguities,
    error: row.brief_error,
    created_at: row.brief_created_at,
    sent_at: row.brief_sent_at,
  };
  return { crew, brief };
}

export type SubmittedAnswer = {
  pointId: string;
  text: string;
  viaVoice?: boolean;
};

/**
 * One answer per point for the round the worker is on. Answers are stored before
 * grading so a gateway failure never loses a worker's words: calling this again
 * grades the stored answers instead of asking the worker to retype them.
 */
export async function submitAnswers(
  token: string,
  round: number,
  submitted: readonly SubmittedAnswer[],
  deps: ApiDeps = {},
): Promise<WorkerViewDTO> {
  const delivery = await loadDeliveryByToken(token);
  if (delivery.briefSource === "recorded") {
    throw conflict(
      "This recorded run is already complete. Start a live briefing to answer as a worker.",
      "recorded_locked",
    );
  }
  if (delivery.status === "cleared") {
    throw conflict("You are all set for this shift.", "already_cleared");
  }
  const language = languageFor(delivery);
  if (!language) {
    throw conflict(
      "Choose your language before answering.",
      "language_required",
    );
  }

  const [points, answers, clarifications] = await Promise.all([
    pointsForBrief(delivery.briefId),
    many<AnswerRow>(
      `SELECT id, point_id, round, question_text, answer_text, answer_english, via_voice, created_at
       FROM answers WHERE delivery_id = $1 ORDER BY round ASC`,
      [delivery.id],
    ),
    many<ClarificationRow>(
      `SELECT c.id, c.point_id, p.label, c.round, c.clarification_native,
              c.clarification_english, c.question_native, c.question_english, c.created_at
       FROM clarifications c JOIN points p ON p.id = c.point_id
       WHERE c.delivery_id = $1 ORDER BY c.round ASC`,
      [delivery.id],
    ),
  ]);
  const state = roundState(answers, clarifications);
  const resultRows = await many<{ round: number; n: number }>(
    `SELECT round, count(*)::int AS n FROM point_results WHERE delivery_id = $1 GROUP BY round`,
    [delivery.id],
  );
  const lastGraded = resultRows.find((row) => row.round === state.maxAnswerRound)?.n ?? 0;
  const awaitingRegrade =
    !state.awaitingAnswer && state.maxAnswerRound > 0 && lastGraded < points.length;
  if (!state.awaitingAnswer && !awaitingRegrade) {
    throw conflict(
      "You have already answered. Your supervisor may send a clarification.",
      "already_answered",
    );
  }
  const targetRound = awaitingRegrade ? state.maxAnswerRound : state.expectedRound;
  if (round !== targetRound) {
    throw conflict(
      `This is round ${targetRound}.`,
      "round_mismatch",
    );
  }

  const activeClarifications = new Map(
    clarifications
      .filter((row) => row.round === state.pendingClarificationRound)
      .map((row) => [row.point_id, row]),
  );
  const expectedPoints = points.filter(
    (point) => state.pendingClarificationRound === 0 || activeClarifications.has(point.id),
  );
  if (expectedPoints.length === 0) {
    throw conflict("There are no questions to answer right now.", "nothing_to_answer");
  }

  const byPoint = new Map(submitted.map((answer) => [answer.pointId, answer]));
  const storedForRound = answers.filter((row) => row.round === targetRound);
  const regradeStored = awaitingRegrade && storedForRound.length === expectedPoints.length;
  if (!regradeStored) {
    if (byPoint.size !== submitted.length) {
      throw badRequest("Each point can only be answered once.", "duplicate_answer");
    }
    for (const point of expectedPoints) {
      const answer = byPoint.get(point.id);
      if (!answer) {
        throw badRequest("Answer every question before submitting.", "answers_incomplete");
      }
      const text = answer.text.trim();
      if (text.length < LIMITS.answerMin || text.length > LIMITS.answerMax) {
        throw badRequest(
          `Keep each answer between ${LIMITS.answerMin} and ${LIMITS.answerMax} characters.`,
          "answer_length",
        );
      }
    }
    for (const pointId of byPoint.keys()) {
      if (!expectedPoints.some((point) => point.id === pointId)) {
        throw badRequest("That question is not part of this round.", "unknown_point");
      }
    }
  }

  const questionFor = (point: PointRow): string => {
    const clarification = activeClarifications.get(point.id);
    if (clarification) return clarification.question_native;
    return point.check_question;
  };

  const existing = answers.filter((row) => row.round === round);
  let storedAnswers: AnswerRow[];
  if (existing.length === 0) {
    storedAnswers = await withTransaction(async (tx) => {
      const rows: AnswerRow[] = [];
      for (const point of expectedPoints) {
        const answer = byPoint.get(point.id);
        if (!answer) continue;
        const inserted = await tx.query<AnswerRow>(
          `INSERT INTO answers
             (delivery_id, point_id, round, question_text, answer_text, via_voice)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (delivery_id, point_id, round) DO NOTHING
           RETURNING id, point_id, round, question_text, answer_text, answer_english,
                     via_voice, created_at`,
          [
            delivery.id,
            point.id,
            round,
            questionFor(point),
            answer.text.trim(),
            answer.viaVoice === true,
          ],
        );
        const row = inserted.rows[0];
        if (row) rows.push(row);
      }
      await appendEvent(tx, {
        crewId: delivery.crewId,
        briefId: delivery.briefId,
        workerId: delivery.workerId,
        actor: "worker",
        type: "answer_submitted",
        payload: { round, answers: rows.length, viaVoice: rows.some((row) => row.via_voice) },
      });
      return rows;
    });
    if (storedAnswers.length !== expectedPoints.length) {
      storedAnswers = await many<AnswerRow>(
        `SELECT id, point_id, round, question_text, answer_text, answer_english, via_voice, created_at
         FROM answers WHERE delivery_id = $1 AND round = $2`,
        [delivery.id, round],
      );
    }
  } else {
    storedAnswers = existing;
  }

  const gradedThisRound = await scalar<number>(
    "SELECT count(*)::int FROM point_results WHERE delivery_id = $1 AND round = $2",
    [delivery.id, round],
  );
  if ((gradedThisRound ?? 0) >= expectedPoints.length) {
    return buildWorkerView(delivery);
  }

  const pointsById = new Map(expectedPoints.map((point) => [point.id, point]));
  const promptPoints = expectedPoints.map((point) => ({
    label: point.label,
    text: point.text,
    critical: point.critical,
    key_terms: point.key_terms ?? [],
    check_question: point.check_question,
    expected_answer: point.expected_answer,
    common_misreadings: Array.isArray(point.common_misreadings)
      ? (point.common_misreadings as string[])
      : [],
  }));
  const promptAnswers = storedAnswers
    .map((row) => {
      const point = pointsById.get(row.point_id);
      if (!point) return null;
      return {
        label: point.label,
        question: row.question_text,
        answer: row.answer_text,
      };
    })
    .filter((item): item is { label: string; question: string; answer: string } => Boolean(item));

  let graded;
  try {
    graded = await gradeAnswerPair({
      language,
      points: promptPoints,
      answers: promptAnswers,
      client: deps.ai ?? undefined,
      context: { crewId: delivery.crewId, briefId: delivery.briefId },
    });
  } catch (error) {
    throw gradingFailure(error);
  }

  const answerRefs = storedAnswers
    .map((row) => {
      const point = pointsById.get(row.point_id);
      if (!point) return null;
      return { pointId: point.id, label: point.label, answerId: row.id };
    })
    .filter((item): item is { pointId: string; label: string; answerId: string } => Boolean(item));

  const ungraded = graded.items.filter(
    (item) => item.finalVerdict === "unclear" && !item.graderA && !item.graderB,
  );
  if (ungraded.length === graded.items.length && graded.items.length > 0) {
    throw unavailable(
      "The answer check could not run. Your answers are saved.",
      "grading_failed",
      "Try submitting again in a moment.",
    );
  }

  await persistGrading({
    crewId: delivery.crewId,
    briefId: delivery.briefId,
    deliveryId: delivery.id,
    workerId: delivery.workerId,
    round,
    languageCode: language.code,
    answers: answerRefs,
    graded,
  });

  const refreshed = await loadDeliveryById(delivery.id);
  return buildWorkerView(refreshed);
}

function gradingFailure(error: unknown): Error {
  if (isAiError(error)) {
    return unavailable(
      "The answer check is unavailable right now. Your answers are saved.",
      "grading_failed",
      "Submit again in a moment, or tell your supervisor.",
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

export async function transcribeForWorker(
  token: string,
  input: { audioBase64: string; mime: string },
  deps: ApiDeps = {},
): Promise<TranscribeResponse> {
  const delivery = await loadDeliveryByToken(token);
  const language = languageFor(delivery);
  if (!language) {
    throw conflict("Choose your language before using voice.", "language_required");
  }
  const mime = input.mime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!AUDIO_MIME.has(mime)) {
    throw badRequest(
      "That audio format is not supported. Record again, or type your answer.",
      "audio_format",
    );
  }
  const base64 = input.audioBase64.replace(/^data:[^,]+,/, "");
  if (base64.length === 0 || base64.length > MAX_AUDIO_BASE64) {
    throw badRequest("Keep the recording under 30 seconds.", "audio_too_large");
  }

  const client = deps.ai ?? undefined;
  const ai = client ?? defaultAiClient();
  try {
    const result = await ai.transcribe({
      language,
      mimeType: mime,
      base64,
      context: { crewId: delivery.crewId, briefId: delivery.briefId },
    });
    const text = result.data.text.trim();
    if (text.length === 0) throw unavailable("We could not hear any words.", "empty_transcript");
    return { text };
  } catch (error) {
    if (isAiError(error)) {
      throw unavailable(
        "Voice transcription is not available right now. Please type your answer.",
        "transcribe_failed",
      );
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
}

export type { GradedPoint };
