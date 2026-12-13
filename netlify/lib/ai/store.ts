import type { Provider } from "../../../shared/constants";
import type { StageName } from "../../../shared/models";
import { many, one, query } from "../db";
import { billingPeriodStart } from "./credits";
import type { AiStore, CachedStage, CallTelemetry } from "./types";

/**
 * PostgreSQL-backed AI store: stage cache, call telemetry, budget accounting.
 * Every query is parameterised; nothing from a model is ever interpolated into SQL.
 */
export const dbAiStore: AiStore = {
  async getCachedStage(key: string): Promise<CachedStage | null> {
    const row = await one<{
      key: string;
      stage: string;
      model: string;
      output: unknown;
      source_call_id: string | null;
      created_at: Date;
      latency_ms: number | null;
    }>(
      `SELECT sc.key, sc.stage, sc.model, sc.output, sc.source_call_id, sc.created_at,
              ac.latency_ms
       FROM stage_cache sc
       LEFT JOIN ai_calls ac ON ac.id = sc.source_call_id
       WHERE sc.key = $1`,
      [key],
    );
    if (!row) return null;
    return {
      key: row.key,
      stage: row.stage,
      model: row.model,
      output: row.output,
      sourceCallId: row.source_call_id ? Number(row.source_call_id) : null,
      createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
      latencyMs: row.latency_ms,
    };
  },

  async putCachedStage(entry): Promise<void> {
    await query(
      `INSERT INTO stage_cache (key, stage, model, output, source_call_id, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, now())
       ON CONFLICT (key) DO UPDATE
         SET output = EXCLUDED.output,
             source_call_id = EXCLUDED.source_call_id,
             created_at = now()`,
      [entry.key, entry.stage, entry.model, JSON.stringify(entry.output), entry.sourceCallId],
    );
  },

  async recordCall(call: CallTelemetry): Promise<number | null> {
    const row = await one<{ id: string }>(
      `INSERT INTO ai_calls
         (crew_id, brief_id, stage, provider, model, language_code, latency_ms,
          input_tokens, output_tokens, ok, is_fallback, from_cache, est_credits, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING id`,
      [
        call.crewId,
        call.briefId,
        call.stage,
        call.provider,
        call.model,
        call.languageCode,
        call.latencyMs,
        call.inputTokens,
        call.outputTokens,
        call.ok,
        call.isFallback,
        call.fromCache,
        call.estCredits,
        call.error,
      ],
    );
    return row ? Number(row.id) : null;
  },

  async creditsUsed(): Promise<number> {
    const rows = await many<{ total: string | null }>(
      `SELECT COALESCE(SUM(est_credits), 0)::text AS total
       FROM ai_calls
       WHERE created_at >= $1`,
      [billingPeriodStart()],
    );
    return Number(rows[0]?.total ?? 0);
  },

  async lastProviderForLanguage(
    briefId: string,
    stage: StageName,
    languageCode: string,
  ): Promise<Provider | null> {
    const row = await one<{ provider: Provider }>(
      `SELECT provider FROM ai_calls
       WHERE brief_id = $1 AND stage = $2 AND language_code = $3
         AND ok AND NOT from_cache
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [briefId, stage, languageCode],
    );
    return row?.provider ?? null;
  },
};
