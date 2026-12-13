import { randomUUID } from "node:crypto";

import type { BriefStateDTO } from "../../../shared/api";
import { RECORDED_BRIEF_ID, RECORDED_CREW_ID } from "../../../shared/constants";
import { newAccessToken } from "../auth";
import { many, one, withTransaction } from "../db";
import { appendEvent } from "../events";
import { conflict, unavailable } from "../errors";
import { requireBrief } from "./context";
import { loadBriefState } from "./state";

type TemplateBrief = {
  id: string;
  crew_id: string;
  ambiguities: unknown;
  sent_at: Date | null;
};

type TemplateWorker = { id: string; ord: number };
type TemplatePoint = {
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
type TemplateTranslation = {
  id: string;
  point_id: string;
  language_code: string;
  attempt: number;
  text_native: string;
  question_native: string;
  text_back: string | null;
  question_back: string | null;
  drift_verdict: string | null;
  drift_note: string | null;
  is_current: boolean;
  created_at: Date;
};
type TemplateDelivery = {
  id: string;
  worker_id: string;
  access_token: string;
  status: string;
  opened_at: Date | null;
  completed_at: Date | null;
};
type TemplateAnswer = {
  id: string;
  delivery_id: string;
  point_id: string;
  round: number;
  question_text: string;
  answer_text: string;
  answer_english: string | null;
  via_voice: boolean;
  created_at: Date;
};
type TemplateVerdict = {
  id: string;
  answer_id: string;
  grader: string;
  provider: string;
  model: string;
  verdict: string;
  evidence_quote: string | null;
  misunderstanding: string | null;
  confidence: string | null;
  created_at: Date;
};
type TemplateResult = {
  delivery_id: string;
  point_id: string;
  round: number;
  final_verdict: string;
  summary: string | null;
  decided_at: Date;
};
type TemplateClarification = {
  id: string;
  delivery_id: string;
  point_id: string;
  round: number;
  clarification_native: string;
  clarification_english: string;
  question_native: string;
  question_english: string;
  created_at: Date;
};

/**
 * Copy the recorded template into a visitor's crew. Times are shifted so the
 * run reads as a coherent five-minute session, but every row stays labelled
 * `source = 'recorded'`. No ai_calls are copied: they would look like live spend
 * that this visitor never caused.
 */
export async function showRecordedRun(
  request: Request,
  briefId: string,
): Promise<BriefStateDTO> {
  const { brief } = await requireBrief(request, briefId);
  if (brief.source === "recorded") {
    const current = await loadBriefState(briefId);
    if (!current) throw new Error("Recorded brief disappeared.");
    return current;
  }
  if (!brief.is_seed) {
    throw conflict(
      "The recorded run only matches the seed instruction.",
      "recorded_seed_only",
      "Write a custom instruction to run it live, or start a new seed briefing.",
    );
  }

  const template = await one<TemplateBrief>(
    `SELECT id, crew_id, ambiguities, sent_at FROM briefs WHERE id = $1`,
    [RECORDED_BRIEF_ID],
  );
  if (!template) {
    throw unavailable(
      "The recorded run is not installed in this database.",
      "recorded_missing",
      "Run the database migrations, or retry the live stage.",
    );
  }

  const [
    templateWorkers,
    targetWorkers,
    points,
    translations,
    deliveries,
    answers,
    verdicts,
    results,
    clarifications,
  ] = await Promise.all([
    many<TemplateWorker>("SELECT id, ord FROM workers WHERE crew_id = $1 ORDER BY ord", [
      RECORDED_CREW_ID,
    ]),
    many<TemplateWorker>("SELECT id, ord FROM workers WHERE crew_id = $1 ORDER BY ord", [
      brief.crew_id,
    ]),
    many<TemplatePoint>(
      `SELECT id, ord, label, text, critical, key_terms, check_question, expected_answer,
              common_misreadings
       FROM points WHERE brief_id = $1 ORDER BY ord`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateTranslation>(
      `SELECT t.id, t.point_id, t.language_code, t.attempt, t.text_native, t.question_native,
              t.text_back, t.question_back, t.drift_verdict, t.drift_note, t.is_current,
              t.created_at
       FROM translations t
       JOIN points p ON p.id = t.point_id
       WHERE p.brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateDelivery>(
      `SELECT id, worker_id, access_token, status, opened_at, completed_at
       FROM deliveries WHERE brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateAnswer>(
      `SELECT a.id, a.delivery_id, a.point_id, a.round, a.question_text, a.answer_text,
              a.answer_english, a.via_voice, a.created_at
       FROM answers a
       JOIN deliveries d ON d.id = a.delivery_id
       WHERE d.brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateVerdict>(
      `SELECT v.id, v.answer_id, v.grader, v.provider, v.model, v.verdict, v.evidence_quote,
              v.misunderstanding, v.confidence::text, v.created_at
       FROM verdicts v
       JOIN answers a ON a.id = v.answer_id
       JOIN deliveries d ON d.id = a.delivery_id
       WHERE d.brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateResult>(
      `SELECT pr.delivery_id, pr.point_id, pr.round, pr.final_verdict, pr.summary, pr.decided_at
       FROM point_results pr
       JOIN deliveries d ON d.id = pr.delivery_id
       WHERE d.brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
    many<TemplateClarification>(
      `SELECT c.id, c.delivery_id, c.point_id, c.round, c.clarification_native,
              c.clarification_english, c.question_native, c.question_english, c.created_at
       FROM clarifications c
       JOIN deliveries d ON d.id = c.delivery_id
       WHERE d.brief_id = $1`,
      [RECORDED_BRIEF_ID],
    ),
  ]);

  const targetByOrd = new Map(targetWorkers.map((worker) => [worker.ord, worker.id]));
  const templateWorkerById = new Map(templateWorkers.map((worker) => [worker.id, worker]));
  const now = Date.now();
  const sourceSentAt = template.sent_at ? template.sent_at.getTime() : now - 6 * 60_000;
  const targetSentAt = now - 5 * 60_000;
  const shift = (value: Date | null): Date | null =>
    value ? new Date(targetSentAt + (value.getTime() - sourceSentAt)) : null;

  await withTransaction(async (tx) => {
    await tx.query("DELETE FROM translation_approvals WHERE brief_id = $1", [briefId]);
    await tx.query("DELETE FROM stage_claims WHERE brief_id = $1", [briefId]);
    await tx.query("DELETE FROM deliveries WHERE brief_id = $1", [briefId]);
    await tx.query("DELETE FROM points WHERE brief_id = $1", [briefId]);

    const pointMap = new Map<string, string>();
    for (const point of points) {
      const id = randomUUID();
      pointMap.set(point.id, id);
      await tx.query(
        `INSERT INTO points
           (id, brief_id, ord, label, text, critical, key_terms, check_question,
            expected_answer, common_misreadings)
         VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10::jsonb)`,
        [
          id,
          briefId,
          point.ord,
          point.label,
          point.text,
          point.critical,
          point.key_terms,
          point.check_question,
          point.expected_answer,
          JSON.stringify(point.common_misreadings ?? []),
        ],
      );
    }

    for (const translation of translations) {
      const pointId = pointMap.get(translation.point_id);
      if (!pointId) continue;
      const id = randomUUID();
      await tx.query(
        `INSERT INTO translations
           (id, point_id, language_code, attempt, text_native, question_native, text_back,
            question_back, drift_verdict, drift_note, is_current, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          pointId,
          translation.language_code,
          translation.attempt,
          translation.text_native,
          translation.question_native,
          translation.text_back,
          translation.question_back,
          translation.drift_verdict,
          translation.drift_note,
          translation.is_current,
          shift(translation.created_at) ?? new Date(),
        ],
      );
    }

    const deliveryMap = new Map<string, string>();
    for (const delivery of deliveries) {
      const templateWorker = templateWorkerById.get(delivery.worker_id);
      const targetWorkerId = templateWorker ? targetByOrd.get(templateWorker.ord) : undefined;
      if (!targetWorkerId) continue;
      const id = randomUUID();
      deliveryMap.set(delivery.id, id);
      await tx.query(
        `INSERT INTO deliveries
           (id, brief_id, worker_id, access_token, status, opened_at, completed_at)
         VALUES ($1, $2, $3, $4, $5::delivery_status, $6, $7)`,
        [
          id,
          briefId,
          targetWorkerId,
          newAccessToken(),
          delivery.status,
          shift(delivery.opened_at),
          shift(delivery.completed_at),
        ],
      );
    }

    const answerMap = new Map<string, string>();
    for (const answer of answers) {
      const deliveryId = deliveryMap.get(answer.delivery_id);
      const pointId = pointMap.get(answer.point_id);
      if (!deliveryId || !pointId) continue;
      const id = randomUUID();
      answerMap.set(answer.id, id);
      await tx.query(
        `INSERT INTO answers
           (id, delivery_id, point_id, round, question_text, answer_text, answer_english,
            via_voice, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          deliveryId,
          pointId,
          answer.round,
          answer.question_text,
          answer.answer_text,
          answer.answer_english,
          answer.via_voice,
          shift(answer.created_at) ?? new Date(),
        ],
      );
    }

    for (const verdict of verdicts) {
      const answerId = answerMap.get(verdict.answer_id);
      if (!answerId) continue;
      await tx.query(
        `INSERT INTO verdicts
           (id, answer_id, grader, provider, model, verdict, evidence_quote, misunderstanding,
            confidence, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          randomUUID(),
          answerId,
          verdict.grader,
          verdict.provider,
          verdict.model,
          verdict.verdict,
          verdict.evidence_quote,
          verdict.misunderstanding,
          verdict.confidence,
          shift(verdict.created_at) ?? new Date(),
        ],
      );
    }

    for (const result of results) {
      const deliveryId = deliveryMap.get(result.delivery_id);
      const pointId = pointMap.get(result.point_id);
      if (!deliveryId || !pointId) continue;
      await tx.query(
        `INSERT INTO point_results
           (delivery_id, point_id, round, final_verdict, summary, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          deliveryId,
          pointId,
          result.round,
          result.final_verdict,
          result.summary,
          shift(result.decided_at) ?? new Date(),
        ],
      );
    }

    for (const clarification of clarifications) {
      const deliveryId = deliveryMap.get(clarification.delivery_id);
      const pointId = pointMap.get(clarification.point_id);
      if (!deliveryId || !pointId) continue;
      await tx.query(
        `INSERT INTO clarifications
           (id, delivery_id, point_id, round, clarification_native, clarification_english,
            question_native, question_english, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          randomUUID(),
          deliveryId,
          pointId,
          clarification.round,
          clarification.clarification_native,
          clarification.clarification_english,
          clarification.question_native,
          clarification.question_english,
          shift(clarification.created_at) ?? new Date(),
        ],
      );
    }

    await tx.query(
      `UPDATE briefs
       SET source = 'recorded',
           is_seed = true,
           status = 'sent',
           ambiguities = $2::jsonb,
           error = NULL,
           created_at = $3,
           sent_at = $4
       WHERE id = $1`,
      [
        briefId,
        JSON.stringify(template.ambiguities ?? []),
        new Date(targetSentAt - 60_000),
        new Date(targetSentAt),
      ],
    );

    await appendEvent(tx, {
      crewId: brief.crew_id,
      briefId,
      actor: "system",
      type: "recorded_run_shown",
      payload: {
        sourceBriefId: RECORDED_BRIEF_ID,
        label: "Recorded demo run",
        deliveries: deliveries.length,
        answers: answers.length,
        clarifications: clarifications.length,
      },
    });
  });

  const state = await loadBriefState(briefId);
  if (!state) throw new Error("Recorded run disappeared after copying.");
  return state;
}
