import type { Provider } from "../../../shared/constants";
import type { GradePairResult, GradedPoint } from "../ai/stages";
import { withTransaction } from "../db";
import { appendEvent } from "../events";
import type { EventActor } from "../events";

export type GradedAnswerRef = {
  pointId: string;
  label: string;
  answerId: string;
};

type GraderRow = {
  grader: "A" | "B";
  provider: Provider;
  model: string;
  item: NonNullable<GradedPoint["graderA"]>;
};

function graderRow(
  graded: GradePairResult,
  name: "A" | "B",
  item: GradedPoint["graderA"],
): GraderRow | null {
  if (!item) return null;
  const stage = name === "A" ? "grade_a" : "grade_b";
  const meta = graded.metas.find((candidate) => candidate.stage === stage);
  if (!meta) return null;
  return { grader: name, provider: meta.provider, model: meta.model, item };
}

/**
 * Write one graded round: one answer already exists per point, two independent
 * verdicts, and the per-point final result. The delivery status is derived from
 * the latest result of every point, so a clarification round can only clear a
 * worker when nothing is left open.
 */
export async function persistGrading(input: {
  crewId: string;
  briefId: string;
  deliveryId: string;
  workerId: string | null;
  round: number;
  languageCode: string;
  answers: readonly GradedAnswerRef[];
  graded: GradePairResult;
  actor?: EventActor;
}): Promise<{ status: "cleared" | "needs_followup"; understood: number; total: number }> {
  const gradedByLabel = new Map(input.graded.items.map((item) => [item.label, item]));
  const actor = input.actor ?? "ai";

  return withTransaction(async (tx) => {
    for (const answer of input.answers) {
      const item = gradedByLabel.get(answer.label);
      if (!item) continue;
      for (const name of ["A", "B"] as const) {
        const row = graderRow(input.graded, name, name === "A" ? item.graderA : item.graderB);
        if (!row) continue;
        await tx.query(
          `INSERT INTO verdicts
             (answer_id, grader, provider, model, verdict, evidence_quote, misunderstanding,
              confidence)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (answer_id, grader) DO UPDATE
             SET provider = EXCLUDED.provider,
                 model = EXCLUDED.model,
                 verdict = EXCLUDED.verdict,
                 evidence_quote = EXCLUDED.evidence_quote,
                 misunderstanding = EXCLUDED.misunderstanding,
                 confidence = EXCLUDED.confidence`,
          [
            answer.answerId,
            row.grader,
            row.provider,
            row.model,
            row.item.verdict,
            row.item.evidence_quote || null,
            row.item.misunderstanding || null,
            row.item.confidence,
          ],
        );
      }
      await tx.query(
        `UPDATE answers
         SET answer_english = coalesce($2, answer_english)
         WHERE id = $1`,
        [answer.answerId, item.answerEnglish || null],
      );
      await tx.query(
        `INSERT INTO point_results
           (delivery_id, point_id, round, final_verdict, summary, decided_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (delivery_id, point_id, round) DO UPDATE
           SET final_verdict = EXCLUDED.final_verdict,
               summary = EXCLUDED.summary,
               decided_at = now()`,
        [input.deliveryId, answer.pointId, input.round, item.finalVerdict, item.summary],
      );
    }

    // These reads must use `tx`: the verdicts and results inserted above are not
    // visible to other pool connections until this transaction commits.
    const latestRows = await tx.query<{
      point_id: string;
      final_verdict: string;
      round: number;
    }>(
      `SELECT DISTINCT ON (point_id) point_id, final_verdict, round
       FROM point_results
       WHERE delivery_id = $1
       ORDER BY point_id, round DESC`,
      [input.deliveryId],
    );
    const latest = latestRows.rows;
    const totalRows = await tx.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM points WHERE brief_id = $1",
      [input.briefId],
    );
    const total = totalRows.rows[0]?.count ?? 0;
    const understood = latest.filter((row) => row.final_verdict === "understood").length;
    const cleared = total > 0 && latest.length === total && understood === total;
    const status = cleared ? "cleared" : "needs_followup";

    await tx.query(
      `UPDATE deliveries
       SET status = $2::delivery_status,
           completed_at = CASE WHEN $2 = 'cleared' THEN now() ELSE NULL END
       WHERE id = $1`,
      [input.deliveryId, status],
    );

    const counts = {
      understood,
      misunderstood: latest.filter((row) => row.final_verdict === "misunderstood").length,
      unclear: latest.filter((row) => row.final_verdict === "unclear").length,
      total,
    };

    await appendEvent(tx, {
      crewId: input.crewId,
      briefId: input.briefId,
      workerId: input.workerId,
      actor,
      type: "graded",
      payload: { round: input.round, languageCode: input.languageCode, ...counts },
    });
    await appendEvent(tx, {
      crewId: input.crewId,
      briefId: input.briefId,
      workerId: input.workerId,
      actor: cleared ? "system" : "ai",
      type: cleared ? "worker_cleared" : "followup_needed",
      payload: { round: input.round, ...counts },
    });

    return { status, understood, total };
  });
}
