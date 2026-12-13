import { createHash } from "node:crypto";

import type {
  InsightsDTO,
  LanguageInsightDTO,
  SuggestionDTO,
  SuggestResponse,
  TermFailureDTO,
} from "../../../shared/api";
import { SAMPLE_CREW_ID, SAMPLE_CREW_NAME } from "../../../shared/constants";
import { languageByCode, languageName } from "../../../shared/languages";
import { defaultAiClient, suggestPhrasing } from "../ai/stages";
import { many, one, query } from "../db";
import { stableStringify } from "../events";
import { badRequest, notFound, unavailable } from "../errors";
import { requireCrew } from "./context";
import type { ApiDeps } from "./stages";
import { crewDto } from "./state";

type ComprehensionRow = {
  language_code: string;
  language_name: string | null;
  total: number;
  understood: number;
  misunderstood: number;
  unclear: number;
};

type DriftRow = {
  language_code: string;
  drifted: number;
  total: number;
};

type TermRow = {
  language_code: string;
  language_name: string | null;
  term: string;
  failures: number;
  total: number;
  last_seen: Date | null;
};

type ExampleRow = {
  language_code: string;
  summary: string;
  decided_at: Date;
};

type TrendRow = {
  language_code: string;
  day: string;
  failures: number;
};

type CachedInsight = {
  payload: { suggestions: SuggestionDTO[] };
};

const TREND_DAYS = 30;

function rate(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part / total) * 10_000) / 10_000;
}

function dayKeys(days: number): string[] {
  const keys: string[] = [];
  const today = Date.now();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(today - offset * 24 * 60 * 60 * 1000);
    keys.push(day.toISOString().slice(0, 10));
  }
  return keys;
}

async function collectInsights(crewId: string): Promise<InsightsDTO | null> {
  const crew = await one<{
    id: string;
    name: string;
    site_type: string;
    supervisor: string;
    owner_token: string;
    is_template: boolean;
    created_at: Date;
  }>(
    `SELECT id, name, site_type, supervisor, owner_token, is_template, created_at
     FROM crews WHERE id = $1`,
    [crewId],
  );
  if (!crew) return null;

  const scope = [crewId, SAMPLE_CREW_ID];
  const trendKeys = dayKeys(TREND_DAYS);

  const [comprehension, drift, terms, examples, trend] = await Promise.all([
    many<ComprehensionRow>(
      `SELECT language_code, max(language_name) AS language_name,
              sum(total)::int AS total, sum(understood)::int AS understood,
              sum(misunderstood)::int AS misunderstood, sum(unclear)::int AS unclear
       FROM v_language_comprehension
       WHERE crew_id = ANY($1::uuid[])
       GROUP BY language_code`,
      [scope],
    ),
    many<DriftRow>(
      `SELECT language_code, sum(drifted)::int AS drifted, sum(total)::int AS total
       FROM v_drift_by_language
       WHERE crew_id = ANY($1::uuid[])
       GROUP BY language_code`,
      [scope],
    ),
    many<TermRow>(
      `SELECT language_code, max(language_name) AS language_name, term,
              sum(failures)::int AS failures, sum(total)::int AS total,
              max(last_seen) AS last_seen
       FROM v_term_failures
       WHERE crew_id = ANY($1::uuid[])
       GROUP BY language_code, term
       ORDER BY language_code ASC, failures DESC, term ASC`,
      [scope],
    ),
    many<ExampleRow>(
      `SELECT w.language_code, pr.summary, pr.decided_at
       FROM point_results pr
       JOIN deliveries d ON d.id = pr.delivery_id
       JOIN workers w ON w.id = d.worker_id
       JOIN briefs b ON b.id = d.brief_id
       WHERE b.crew_id = ANY($1::uuid[])
         AND pr.final_verdict <> 'understood'
         AND pr.summary IS NOT NULL AND pr.summary <> ''
       ORDER BY pr.decided_at DESC
       LIMIT 120`,
      [scope],
    ),
    many<TrendRow>(
      `SELECT w.language_code,
              to_char(date_trunc('day', pr.decided_at), 'YYYY-MM-DD') AS day,
              count(*) FILTER (WHERE pr.final_verdict <> 'understood')::int AS failures
       FROM point_results pr
       JOIN deliveries d ON d.id = pr.delivery_id
       JOIN workers w ON w.id = d.worker_id
       JOIN briefs b ON b.id = d.brief_id
       WHERE b.crew_id = ANY($1::uuid[])
         AND pr.decided_at >= now() - interval '${TREND_DAYS} days'
       GROUP BY w.language_code, day
       ORDER BY day ASC`,
      [scope],
    ),
  ]);

  const codes = new Set<string>();
  for (const row of comprehension) codes.add(row.language_code);
  for (const row of drift) codes.add(row.language_code);
  for (const row of terms) codes.add(row.language_code);
  for (const row of trend) codes.add(row.language_code);

  const termsByLanguage = new Map<string, TermFailureDTO[]>();
  for (const row of terms) {
    const list = termsByLanguage.get(row.language_code) ?? [];
    if (list.length >= 4) continue;
    list.push({
      term: row.term,
      failures: row.failures,
      total: row.total,
      rate: rate(row.failures, row.total),
      lastSeen: row.last_seen ? new Date(row.last_seen).toISOString() : null,
    });
    termsByLanguage.set(row.language_code, list);
  }

  const examplesByLanguage = new Map<string, string[]>();
  for (const row of examples) {
    const list = examplesByLanguage.get(row.language_code) ?? [];
    if (list.length >= 4) continue;
    if (!list.includes(row.summary)) list.push(row.summary);
    examplesByLanguage.set(row.language_code, list);
  }

  const trendByLanguage = new Map<string, Map<string, number>>();
  for (const row of trend) {
    const days = trendByLanguage.get(row.language_code) ?? new Map<string, number>();
    days.set(row.day, row.failures);
    trendByLanguage.set(row.language_code, days);
  }

  const languages: LanguageInsightDTO[] = [...codes]
    .sort((a, b) => a.localeCompare(b))
    .map((code) => {
      const comp = comprehension.find((row) => row.language_code === code);
      const dr = drift.find((row) => row.language_code === code);
      const days = trendByLanguage.get(code) ?? new Map<string, number>();
      return {
        languageCode: code,
        languageName:
          comp?.language_name ??
          terms.find((row) => row.language_code === code)?.language_name ??
          languageName(code),
        comprehension: {
          total: comp?.total ?? 0,
          understood: comp?.understood ?? 0,
          misunderstood: comp?.misunderstood ?? 0,
          unclear: comp?.unclear ?? 0,
          rate: rate(comp?.understood ?? 0, comp?.total ?? 0),
        },
        drift: {
          drifted: dr?.drifted ?? 0,
          total: dr?.total ?? 0,
          rate: rate(dr?.drifted ?? 0, dr?.total ?? 0),
        },
        terms: termsByLanguage.get(code) ?? [],
        examples: examplesByLanguage.get(code) ?? [],
        trend: trendKeys.map((key) => days.get(key) ?? 0),
        suggestions: [],
      };
    });

  const totals = languages.reduce(
    (acc, language) => ({
      results: acc.results + language.comprehension.total,
      understood: acc.understood + language.comprehension.understood,
    }),
    { results: 0, understood: 0 },
  );

  return {
    crew: crewDto(crew),
    includesSampleHistory: true,
    sampleCrewName: SAMPLE_CREW_NAME,
    languages,
    totals: {
      results: totals.results,
      understood: totals.understood,
      rate: rate(totals.understood, totals.results),
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function getInsights(request: Request, crewId: string): Promise<InsightsDTO> {
  const crew = await requireCrew(request, crewId);
  const insights = await collectInsights(crew.id);
  if (!insights) throw notFound("That crew does not exist.", "crew_missing");
  return insights;
}

function suggestionCacheKey(
  crewId: string,
  languageCode: string,
  stats: unknown,
): { key: string; hash: string } {
  const hash = createHash("sha256").update(stableStringify(stats)).digest("hex");
  return { key: `${crewId}:${languageCode}:${hash}`, hash };
}

/**
 * One AI call per language and data hash. The cached row is the honest answer:
 * nothing is regenerated for identical evidence, so the button is cheap and the
 * numbers cannot drift between two reads of the same session.
 */
export async function suggestForLanguage(
  request: Request,
  crewId: string,
  requested: string,
  deps: ApiDeps = {},
): Promise<SuggestResponse> {
  const crew = await requireCrew(request, crewId);
  const language = languageByCode(requested);
  if (!language) throw badRequest("That language is not supported yet.", "unknown_language");

  const insights = await collectInsights(crew.id);
  if (!insights) throw notFound("That crew does not exist.", "crew_missing");
  const languageInsight = insights.languages.find((row) => row.languageCode === language.code);
  if (!languageInsight || languageInsight.terms.length === 0) {
    throw unavailable(
      "There is not enough failure evidence for that language yet.",
      "no_evidence",
      "Run a briefing and let a worker answer first.",
    );
  }

  const stats = {
    language: language.name,
    terms: languageInsight.terms.map((term) => ({
      term: term.term,
      failures: term.failures,
      total: term.total,
    })),
    examples: languageInsight.examples,
  };
  const { key, hash } = suggestionCacheKey(crew.id, language.code, stats);

  const cached = await one<CachedInsight>(
    "SELECT payload FROM insight_cache WHERE key = $1",
    [key],
  );
  if (cached) {
    return {
      languageCode: language.code,
      suggestions: cached.payload.suggestions ?? [],
      cached: true,
      credits: 0,
    };
  }

  const client = deps.ai ?? defaultAiClient();
  let result;
  try {
    result = await suggestPhrasing({
      language,
      stats,
      client,
      context: { crewId: crew.id },
    });
  } catch {
    throw unavailable(
      "The phrasing suggestion could not run right now. Try again in a moment.",
      "suggest_failed",
    );
  }

  const suggestions: SuggestionDTO[] = result.suggestions.map((item) => ({
    term: item.term,
    whyItFails: item.why_it_fails,
    betterEnglish: item.better_phrasing_english,
    betterNative: item.better_phrasing_native,
  }));

  await query(
    `INSERT INTO insight_cache (key, payload)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, created_at = now()`,
    [key, JSON.stringify({ suggestions, hash })],
  );

  return {
    languageCode: language.code,
    suggestions,
    cached: false,
    credits: result.meta.estCredits,
  };
}
