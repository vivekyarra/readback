import type { AiCallDTO, CallsDTO, TableCountDTO } from "../../../shared/api";
import type { Provider } from "../../../shared/constants";
import { many } from "../db";
import { requireCrew } from "./context";
import { crewDto, iso } from "./state";

type CallRow = {
  id: string;
  brief_id: string | null;
  stage: string;
  provider: Provider;
  model: string;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  ok: boolean;
  is_fallback: boolean;
  from_cache: boolean;
  est_credits: string;
  error: string | null;
  created_at: Date;
};

const TABLES = [
  "workers",
  "briefs",
  "points",
  "translations",
  "deliveries",
  "answers",
  "verdicts",
  "point_results",
  "clarifications",
  "events",
  "ai_calls",
] as const;

const COUNT_SQL = `
  SELECT 'workers' AS table, count(*)::int AS count FROM workers WHERE crew_id = $1
  UNION ALL SELECT 'briefs', count(*)::int FROM briefs WHERE crew_id = $1
  UNION ALL SELECT 'points', count(*)::int FROM points p
    JOIN briefs b ON b.id = p.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'translations', count(*)::int FROM translations t
    JOIN points p ON p.id = t.point_id JOIN briefs b ON b.id = p.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'deliveries', count(*)::int FROM deliveries d
    JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'answers', count(*)::int FROM answers a
    JOIN deliveries d ON d.id = a.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'verdicts', count(*)::int FROM verdicts v
    JOIN answers a ON a.id = v.answer_id
    JOIN deliveries d ON d.id = a.delivery_id
    JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'point_results', count(*)::int FROM point_results pr
    JOIN deliveries d ON d.id = pr.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'clarifications', count(*)::int FROM clarifications c
    JOIN deliveries d ON d.id = c.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
  UNION ALL SELECT 'events', count(*)::int FROM events WHERE crew_id = $1
  UNION ALL SELECT 'ai_calls', count(*)::int FROM ai_calls WHERE crew_id = $1
`;

/**
 * "Under the hood" is intentionally blunt: every model attempt for this crew,
 * with its provider and real latency, plus the database row counts the claim
 * depends on. It shows the wiring rather than asking judges to trust a diagram.
 */
export async function getCalls(request: Request, crewId: string): Promise<CallsDTO> {
  const crew = await requireCrew(request, crewId);

  const [rows, countRows] = await Promise.all([
    many<CallRow>(
      `SELECT id, brief_id, stage, provider, model, latency_ms, input_tokens, output_tokens,
              ok, is_fallback, from_cache, est_credits::text AS est_credits, error, created_at
       FROM ai_calls WHERE crew_id = $1 ORDER BY id DESC LIMIT 500`,
      [crew.id],
    ),
    many<TableCountDTO>("SELECT * FROM (" + COUNT_SQL + ") counts", [crew.id]),
  ]);

  const byTable = new Map(countRows.map((row) => [row.table, row.count]));
  const counts: TableCountDTO[] = TABLES.map((table) => ({
    table,
    count: byTable.get(table) ?? 0,
  }));

  const calls: AiCallDTO[] = rows.map((row) => ({
    id: String(row.id),
    briefId: row.brief_id,
    stage: row.stage,
    provider: row.provider,
    model: row.model,
    latencyMs: row.latency_ms,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    ok: row.ok,
    isFallback: row.is_fallback,
    fromCache: row.from_cache,
    estCredits: Number(row.est_credits),
    error: row.error,
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  }));

  return {
    crew: crewDto(crew),
    calls,
    counts,
    generatedAt: new Date().toISOString(),
  };
}
