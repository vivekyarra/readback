import { randomUUID } from "node:crypto";

import { query } from "../db";
import { conflict } from "../errors";

export type StageClaim = {
  id: string;
  release: () => Promise<void>;
};

const DEFAULT_TTL_SECONDS = 90;

/**
 * A stage claim is a short lease held in the database, not an open transaction.
 * AI calls take seconds and the pool only has five connections: holding a
 * transaction across them would starve the stage cache and telemetry writers.
 * A crashed function releases its claim by expiry, never permanently.
 */
export async function claimStage(
  briefId: string,
  stage: string,
  ttlSeconds = DEFAULT_TTL_SECONDS,
): Promise<StageClaim> {
  const claimId = randomUUID();
  const result = await query<{ claim_id: string }>(
    `INSERT INTO stage_claims (brief_id, stage, claim_id, claimed_at, expires_at)
     VALUES ($1, $2, $3, now(), now() + ($4::int * interval '1 second'))
     ON CONFLICT (brief_id, stage) DO UPDATE
       SET claim_id = EXCLUDED.claim_id,
           claimed_at = now(),
           expires_at = EXCLUDED.expires_at
       WHERE stage_claims.expires_at < now()
     RETURNING claim_id`,
    [briefId, stage, claimId, ttlSeconds],
  );

  if (!result.rows[0]) {
    throw conflict(
      "That stage is already running for this briefing.",
      "stage_running",
      "Wait a few seconds and try again. The other run will not be duplicated.",
    );
  }

  return {
    id: claimId,
    release: async () => {
      await query(
        "DELETE FROM stage_claims WHERE brief_id = $1 AND stage = $2 AND claim_id = $3",
        [briefId, stage, claimId],
      );
    },
  };
}

export async function clearExpiredClaims(): Promise<void> {
  await query("DELETE FROM stage_claims WHERE expires_at < now()");
}
