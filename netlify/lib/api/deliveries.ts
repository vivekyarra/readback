import type { BriefStateDTO, StageFailureDTO } from "../../../shared/api";
import { LIMITS } from "../../../shared/constants";
import { SEED_ANSWERS, SEED_CLARIFICATIONS } from "../../../shared/demo";
import type { DemoPointLabel, DemoWorkerKey } from "../../../shared/demo";
import { defaultAiClient, clarifyPoint, gradeAnswerPair, simulateWorker } from "../ai/stages";
import type { PromptPoint, PromptWorker } from "../ai/prompts";
import { many, one, withTransaction } from "../db";
import { appendEvent } from "../events";
import { conflict, unavailable } from "../errors";
import type { BriefRow, CrewRow } from "./context";
import { requireBrief } from "./context";
import { persistGrading } from "./grade";
import { loadBriefState } from "./state";
import type { ApiDeps } from "./stages";
import type { DeliveryContext, PointRow } from "./worker";
import { languageFor, loadDeliveryById, pointsForBrief } from "./worker";

type AnswerRow = {
  id: string;
  point_id: string;
  round: number;
  question_text: string;
  answer_text: string;
};

type ResultRow = {
  point_id: string;
  round: number;
  final_verdict: "understood" | "misunderstood" | "unclear";
  summary: string | null;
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
};

type TranslationRow = {
  point_id: string;
  text_native: string;
  question_native: string;
};

const PROFILES: Record<string, string> = {
  ramon:
    "You understand most things, but you misread exactly ONE critical point in a natural way: confuse a similar-sounding word, miss a negation, or treat a rule as optional. Answer all other points correctly.",
  arjun:
    "You treat one 'always' rule as 'only when something goes wrong'. Answer every other point correctly.",
  maricel: "You understand everything.",
  minh: "You understand everything.",
};

const UNDERSTANDS_CLARIFICATION =
  "You now understand the clarified point. Answer the new question correctly and briefly.";

function promptPoint(point: PointRow): PromptPoint {
  return {
    label: point.label,
    text: point.text,
    critical: point.critical,
    key_terms: point.key_terms ?? [],
    check_question: point.check_question,
    expected_answer: point.expected_answer,
    common_misreadings: Array.isArray(point.common_misreadings)
      ? (point.common_misreadings as string[])
      : [],
  };
}

function pointLabel(point: PointRow): DemoPointLabel {
  return point.label as DemoPointLabel;
}

function demoKey(delivery: DeliveryContext): DemoWorkerKey | null {
  const profile = delivery.simProfile;
  if (profile === "ramon" || profile === "maricel" || profile === "arjun" || profile === "minh") {
    return profile;
  }
  return null;
}

async function deliveryForWorker(briefId: string, workerId: string): Promise<DeliveryContext> {
  const row = await one<{ id: string }>(
    "SELECT id FROM deliveries WHERE brief_id = $1 AND worker_id = $2",
    [briefId, workerId],
  );
  if (!row) {
    throw conflict(
      "Send the briefing before simulating an answer.",
      "not_sent",
    );
  }
  return loadDeliveryById(row.id);
}

async function stateFor(briefId: string, failures: StageFailureDTO[] = []): Promise<BriefStateDTO> {
  const state = await loadBriefState(briefId, failures);
  if (!state) throw conflict("That briefing disappeared.", "brief_missing");
  return state;
}

/**
 * A simulated worker answers the round the delivery is on. Seed briefings use
 * the frozen scripted answers from `shared/demo.ts`; custom briefings use the
 * persona prompt, so the demo never invents worker words for a custom run.
 */
export async function simulateDelivery(
  request: Request,
  briefId: string,
  workerId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const { crew, brief } = await requireBrief(request, briefId);
  const delivery = await deliveryForWorker(briefId, workerId);
  if (!delivery.isSimulated) {
    throw conflict("Only simulated workers can be answered automatically.", "not_simulated");
  }
  await runSimulation(crew, brief, delivery, deps, null);
  return stateFor(briefId);
}

/** Answer one clarified point for a simulated worker, after a clarification. */
export async function simulateReanswer(
  request: Request,
  deliveryId: string,
  pointId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const delivery = await loadDeliveryById(deliveryId);
  const { crew, brief } = await requireBrief(request, delivery.briefId);
  if (!delivery.isSimulated) {
    throw conflict("Only simulated workers can be answered automatically.", "not_simulated");
  }
  await runSimulation(crew, brief, delivery, deps, pointId);
  return stateFor(delivery.briefId);
}

async function runSimulation(
  crew: CrewRow,
  brief: BriefRow,
  delivery: DeliveryContext,
  deps: ApiDeps,
  onlyPointId: string | null,
): Promise<void> {
  if (brief.source === "recorded") {
    throw conflict(
      "The recorded run is a finished session.",
      "recorded_locked",
    );
  }
  const language = languageFor(delivery);
  if (!language) {
    throw conflict("That worker has no language yet.", "language_required");
  }

  const [points, answers, results, clarifications, translations] = await Promise.all([
    pointsForBrief(brief.id),
    many<AnswerRow>(
      `SELECT id, point_id, round, question_text, answer_text
       FROM answers WHERE delivery_id = $1 ORDER BY round ASC`,
      [delivery.id],
    ),
    many<ResultRow>(
      `SELECT point_id, round, final_verdict, summary
       FROM point_results WHERE delivery_id = $1 ORDER BY round ASC`,
      [delivery.id],
    ),
    many<ClarificationRow>(
      `SELECT c.id, c.point_id, p.label, c.round, c.clarification_native,
              c.clarification_english, c.question_native, c.question_english
       FROM clarifications c JOIN points p ON p.id = c.point_id
       WHERE c.delivery_id = $1 ORDER BY c.round ASC`,
      [delivery.id],
    ),
    many<TranslationRow>(
      `SELECT t.point_id, t.text_native, t.question_native
       FROM translations t JOIN points p ON p.id = t.point_id
       WHERE p.brief_id = $1 AND t.language_code = $2 AND t.is_current`,
      [brief.id, language.code],
    ),
  ]);

  if (points.length === 0) {
    throw conflict("Split the briefing before simulating answers.", "split_required");
  }

  const maxAnswerRound = answers.reduce((max, row) => Math.max(max, row.round), 0);
  const maxClarificationRound = clarifications.reduce((max, row) => Math.max(max, row.round), 0);
  const pendingClarificationRound =
    maxClarificationRound > maxAnswerRound ? maxClarificationRound : 0;
  const targetRound = pendingClarificationRound > 0 ? pendingClarificationRound : maxAnswerRound + 1;

  const activeClarifications = new Map(
    clarifications
      .filter((row) => row.round === pendingClarificationRound)
      .map((row) => [row.point_id, row]),
  );
  let expected = points.filter(
    (point) => pendingClarificationRound === 0 || activeClarifications.has(point.id),
  );
  if (onlyPointId) {
    expected = expected.filter((point) => point.id === onlyPointId);
    if (expected.length === 0) {
      throw conflict("That point is not waiting for a new answer.", "nothing_to_answer");
    }
  }
  if (expected.length === 0) return;

  const alreadyAnswered = new Set(
    answers.filter((row) => row.round === targetRound).map((row) => row.point_id),
  );
  const toAnswer = expected.filter((point) => !alreadyAnswered.has(point.id));
  if (toAnswer.length === 0) {
    const gradedForRound = new Set(
      results.filter((row) => row.round === targetRound).map((row) => row.point_id),
    );
    const ungraded = expected.filter((point) => !gradedForRound.has(point.id));
    if (ungraded.length === 0) return;
  }

  const labels = new Set(toAnswer.map((point) => point.label));
  const translationByPoint = new Map(translations.map((row) => [row.point_id, row]));
  const questionFor = (point: PointRow): string => {
    const clarification = activeClarifications.get(point.id);
    if (clarification) return clarification.question_native;
    return translationByPoint.get(point.id)?.question_native ?? point.check_question;
  };

  const demo = demoKey(delivery);
  let answersNative: { label: string; answer: string; question: string }[] = [];

  if (brief.is_seed && demo) {
    answersNative = SEED_ANSWERS.filter(
      (row) =>
        row.workerKey === demo && row.round === targetRound && labels.has(row.label),
    ).map((row) => ({ label: row.label, answer: row.answerText, question: row.questionText }));
    if (answersNative.length !== toAnswer.length) {
      // A supervisor clarified a point the frozen run did not script: fall
      // through to the persona so the demo can still show the loop.
      answersNative = await personaAnswers(delivery, language.name, toAnswer, activeClarifications, questionFor, deps);
    }
  } else {
    answersNative = await personaAnswers(delivery, language.name, toAnswer, activeClarifications, questionFor, deps);
  }

  const answersByLabel = new Map(answersNative.map((row) => [row.label, row]));
  const stored: { pointId: string; label: string; answerId: string }[] = [];

  await withTransaction(async (tx) => {
    for (const point of toAnswer) {
      const generated = answersByLabel.get(point.label);
      if (!generated) continue;
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO answers
           (delivery_id, point_id, round, question_text, answer_text, via_voice)
         VALUES ($1, $2, $3, $4, $5, false)
         ON CONFLICT (delivery_id, point_id, round) DO NOTHING
         RETURNING id`,
        [delivery.id, point.id, targetRound, questionFor(point), generated.answer],
      );
      const answerId = inserted.rows[0]?.id;
      if (answerId) {
        stored.push({ pointId: point.id, label: point.label, answerId });
      }
    }
    await appendEvent(tx, {
      crewId: crew.id,
      briefId: brief.id,
      workerId: delivery.workerId,
      actor: "worker",
      type: "answer_submitted",
      payload: {
        round: targetRound,
        answers: stored.length,
        simulated: true,
        profile: delivery.simProfile,
      },
    });
  });

  if (stored.length === 0) return;

  const pointsById = new Map(toAnswer.map((point) => [point.id, point]));
  const promptAnswers = stored.map((row) => {
    const point = pointsById.get(row.pointId);
    return {
      label: row.label,
      question: questionFor(point as PointRow),
      answer: answersByLabel.get(row.label)?.answer ?? "",
    };
  });

  let graded;
  try {
    graded = await gradeAnswerPair({
      language,
      points: toAnswer.map(promptPoint),
      answers: promptAnswers,
      client: deps.ai ?? undefined,
      context: { crewId: crew.id, briefId: brief.id },
    });
  } catch {
    throw unavailable(
      "The simulated answer was saved but grading failed. Try again.",
      "grading_failed",
    );
  }

  await persistGrading({
    crewId: crew.id,
    briefId: brief.id,
    deliveryId: delivery.id,
    workerId: delivery.workerId,
    round: targetRound,
    languageCode: language.code,
    answers: stored,
    graded,
  });
}

async function personaAnswers(
  delivery: DeliveryContext,
  languageName: string,
  points: readonly PointRow[],
  activeClarifications: Map<string, ClarificationRow>,
  questionFor: (point: PointRow) => string,
  deps: ApiDeps,
): Promise<{ label: string; answer: string; question: string }[]> {
  const profile = PROFILES[delivery.simProfile ?? ""] ?? PROFILES.maricel ?? "";
  const promptProfile =
    activeClarifications.size > 0 ? `${profile} ${UNDERSTANDS_CLARIFICATION}` : profile;
  const worker: PromptWorker = {
    name: delivery.workerName,
    role: delivery.role,
    languageName,
    profile: promptProfile,
  };
  const promptPoints = points.map((point) => ({
    ...promptPoint(point),
    text_native: activeClarifications.get(point.id)?.clarification_native ?? point.text,
    question_native: questionFor(point),
  }));
  try {
    const result = await simulateWorker({
      worker,
      points: promptPoints,
      client: deps.ai ?? defaultAiClient(),
      context: { crewId: delivery.crewId, briefId: delivery.briefId },
    });
    return result.answers.map((answer) => ({
      label: answer.label,
      answer: answer.answerNative,
      question: questionFor(points.find((point) => point.label === answer.label) as PointRow),
    }));
  } catch {
    throw unavailable(
      "The simulated worker could not answer right now.",
      "simulate_failed",
    );
  }
}

/**
 * Ask the model for a clarification that fixes exactly the confusion the grader
 * described. Seed runs reuse the frozen clarification when one exists, so the
 * demo loop is deterministic and costs nothing.
 */
export async function clarifyDelivery(
  request: Request,
  deliveryId: string,
  pointId: string,
  deps: ApiDeps = {},
): Promise<BriefStateDTO> {
  const delivery = await loadDeliveryById(deliveryId);
  const { crew, brief } = await requireBrief(request, delivery.briefId);
  if (brief.source === "recorded") {
    throw conflict("The recorded run is a finished session.", "recorded_locked");
  }
  const language = languageFor(delivery);
  if (!language) {
    throw conflict("That worker has no language yet.", "language_required");
  }

  const [points, answerRows, resultRows] = await Promise.all([
    pointsForBrief(brief.id),
    many<AnswerRow>(
      `SELECT id, point_id, round, question_text, answer_text
       FROM answers WHERE delivery_id = $1 ORDER BY round DESC`,
      [delivery.id],
    ),
    many<ResultRow>(
      `SELECT point_id, round, final_verdict, summary
       FROM point_results WHERE delivery_id = $1 ORDER BY round DESC`,
      [delivery.id],
    ),
  ]);
  const point = points.find((candidate) => candidate.id === pointId);
  if (!point) throw conflict("That point is not part of this briefing.", "unknown_point");

  const latestResult = resultRows.find((row) => row.point_id === pointId) ?? null;
  if (!latestResult) {
    throw conflict("The worker has not answered that point yet.", "not_answered");
  }
  if (latestResult.final_verdict === "understood") {
    throw conflict("That point is already understood.", "already_understood");
  }
  const latestAnswer = answerRows.find((row) => row.point_id === pointId) ?? null;
  if (!latestAnswer) {
    throw conflict("The worker has not answered that point yet.", "not_answered");
  }

  const round = latestResult.round + 1;
  if (round > LIMITS.maxClarificationRounds) {
    throw conflict(
      "This point has reached the clarification limit for the demo.",
      "clarification_limit",
      "Reword the instruction and send a fresh briefing.",
    );
  }
  const existing = await one<{ id: string }>(
    "SELECT id FROM clarifications WHERE delivery_id = $1 AND point_id = $2 AND round = $3",
    [delivery.id, pointId, round],
  );
  if (existing) return stateFor(brief.id);

  const demo = demoKey(delivery);
  const frozen = brief.is_seed && demo
    ? SEED_CLARIFICATIONS.find(
        (row) =>
          row.workerKey === demo && row.label === pointLabel(point) && row.round === round,
      ) ?? null
    : null;

  let clarification: {
    clarificationNative: string;
    clarificationEnglish: string;
    questionNative: string;
    questionEnglish: string;
  } | null = frozen
    ? {
        clarificationNative: frozen.clarificationNative,
        clarificationEnglish: frozen.clarificationEnglish,
        questionNative: frozen.questionNative,
        questionEnglish: frozen.questionEnglish,
      }
    : null;

  if (!clarification) {
    try {
      const result = await clarifyPoint({
        language,
        point: promptPoint(point),
        workerAnswer: latestAnswer.answer_text,
        misunderstanding: latestResult.summary ?? "The answer did not show the correct action.",
        client: deps.ai ?? defaultAiClient(),
        context: { crewId: crew.id, briefId: brief.id },
      });
      clarification = {
        clarificationNative: result.clarification.clarification_native,
        clarificationEnglish: result.clarification.clarification_english,
        questionNative: result.clarification.question_native,
        questionEnglish: result.clarification.question_english,
      };
    } catch {
      throw unavailable(
        "The clarification could not be written right now. Try again.",
        "clarify_failed",
      );
    }
  }

  await withTransaction(async (tx) => {
    const inserted = await tx.query(
      `INSERT INTO clarifications
         (delivery_id, point_id, round, clarification_native, clarification_english,
          question_native, question_english)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (delivery_id, point_id, round) DO NOTHING
       RETURNING id`,
      [
        delivery.id,
        pointId,
        round,
        clarification.clarificationNative,
        clarification.clarificationEnglish,
        clarification.questionNative,
        clarification.questionEnglish,
      ],
    );
    if ((inserted.rowCount ?? 0) > 0) {
      await tx.query(
        `UPDATE deliveries
         SET status = 'needs_followup', completed_at = NULL
         WHERE id = $1 AND status <> 'cleared'`,
        [delivery.id],
      );
      await appendEvent(tx, {
        crewId: crew.id,
        briefId: brief.id,
        workerId: delivery.workerId,
        actor: "supervisor",
        type: "clarification_sent",
        payload: {
          label: point.label,
          round,
          frozen: Boolean(frozen),
          misunderstanding: latestResult.summary,
        },
      });
    }
  });

  return stateFor(brief.id);
}
