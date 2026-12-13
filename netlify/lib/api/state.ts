import type {
  AnswerDetailDTO,
  ApprovalDTO,
  BriefDTO,
  BriefStateDTO,
  BriefStatus,
  ClarificationDTO,
  CrewDTO,
  CrewStateDTO,
  DeliveryBoardDTO,
  DeliveryStatus,
  GraderDetailDTO,
  LanguageStateDTO,
  PointDTO,
  PointResultDTO,
  StageFailureDTO,
  TranslationDTO,
  WorkerDTO,
} from "../../../shared/api";
import type { LanguageInfo } from "../../../shared/languages";
import { languageByCode, LANGUAGES } from "../../../shared/languages";
import type { DriftVerdictName, FinalVerdict, GraderVerdict } from "../../../shared/verdict";
import { isSeriousDrift } from "../../../shared/verdict";
import { many, one } from "../db";
import type { BriefRow, CrewRow } from "./context";

type PointRow = {
  id: string;
  brief_id: string;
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
  id: string;
  point_id: string;
  label: string;
  point_ord: number;
  language_code: string;
  attempt: number;
  text_native: string;
  question_native: string;
  text_back: string | null;
  question_back: string | null;
  drift_verdict: DriftVerdictName | null;
  drift_note: string | null;
  is_current: boolean;
  created_at: Date;
};

type DeliveryRow = {
  id: string;
  brief_id: string;
  worker_id: string;
  access_token: string;
  status: DeliveryStatus;
  opened_at: Date | null;
  completed_at: Date | null;
  name: string;
  role: string;
  language_code: string | null;
  language_name: string | null;
  is_simulated: boolean;
  is_judge_slot: boolean;
  ord: number;
};

type ResultRow = {
  delivery_id: string;
  point_id: string;
  label: string;
  round: number;
  final_verdict: FinalVerdict;
  summary: string | null;
  decided_at: Date;
};

type ClarificationRow = {
  id: string;
  delivery_id: string;
  worker_id: string;
  worker_name: string;
  point_id: string;
  label: string;
  round: number;
  clarification_native: string;
  clarification_english: string;
  question_native: string;
  question_english: string;
  created_at: Date;
};

type ApprovalRow = {
  language_code: string;
  approved_at: Date;
};

type AnswerRow = {
  id: string;
  delivery_id: string;
  point_id: string;
  label: string;
  point_ord: number;
  round: number;
  question_text: string;
  answer_text: string;
  answer_english: string | null;
  via_voice: boolean;
  created_at: Date;
  grader: "A" | "B" | null;
  provider: string | null;
  model: string | null;
  verdict: GraderVerdict | null;
  evidence_quote: string | null;
  misunderstanding: string | null;
  confidence: string | null;
};

type WorkerRow = {
  id: string;
  crew_id: string;
  name: string;
  role: string;
  language_code: string | null;
  language_name: string | null;
  is_simulated: boolean;
  is_judge_slot: boolean;
  ord: number;
};

export function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function briefDto(row: BriefRow): BriefDTO {
  return {
    id: row.id,
    crewId: row.crew_id,
    originalText: row.original_text,
    status: row.status as BriefStatus,
    isSeed: row.is_seed,
    source: row.source as BriefDTO["source"],
    ambiguities: asArray<{ phrase?: string; question_to_supervisor?: string }>(row.ambiguities)
      .map((item) => ({
        phrase: typeof item.phrase === "string" ? item.phrase : "",
        questionToSupervisor:
          typeof item.question_to_supervisor === "string" ? item.question_to_supervisor : "",
      }))
      .filter((item) => item.phrase.length > 0),
    error: row.error,
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    sentAt: iso(row.sent_at),
  };
}

export function crewDto(row: CrewRow): CrewDTO {
  return {
    id: row.id,
    name: row.name,
    siteType: row.site_type,
    supervisor: row.supervisor,
    isTemplate: row.is_template,
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  };
}

function workerDto(row: WorkerRow): WorkerDTO {
  return {
    id: row.id,
    crewId: row.crew_id,
    name: row.name,
    role: row.role,
    languageCode: row.language_code,
    languageName: row.language_name,
    isSimulated: row.is_simulated,
    isJudgeSlot: row.is_judge_slot,
  };
}

export async function loadCrewState(crewId: string): Promise<CrewStateDTO | null> {
  const crew = await one<CrewRow>(
    `SELECT id, name, site_type, supervisor, owner_token, is_template, created_at
     FROM crews WHERE id = $1`,
    [crewId],
  );
  if (!crew) return null;

  const workers = await many<WorkerRow>(
    `SELECT id, crew_id, name, role, language_code, language_name, is_simulated,
            is_judge_slot, ord
     FROM workers WHERE crew_id = $1 ORDER BY ord ASC`,
    [crewId],
  );
  const briefs = await many<BriefRow>(
    `SELECT id, crew_id, original_text, status, is_seed, source, ambiguities, error,
            created_at, sent_at
     FROM briefs WHERE crew_id = $1 ORDER BY created_at DESC`,
    [crewId],
  );

  return {
    crew: crewDto(crew),
    workers: workers.map(workerDto),
    briefs: briefs.map(briefDto),
  };
}

export async function loadBriefState(
  briefId: string,
  failures: StageFailureDTO[] = [],
): Promise<BriefStateDTO | null> {
  const brief = await one<BriefRow>(
    `SELECT id, crew_id, original_text, status, is_seed, source, ambiguities, error,
            created_at, sent_at
     FROM briefs WHERE id = $1`,
    [briefId],
  );
  if (!brief) return null;

  const [
    points,
    translations,
    deliveries,
    results,
    clarifications,
    approvalRows,
    languageRows,
    answerRows,
  ] = await Promise.all([
      many<PointRow>(
        `SELECT id, brief_id, ord, label, text, critical, key_terms, check_question,
                expected_answer, common_misreadings
         FROM points WHERE brief_id = $1 ORDER BY ord ASC`,
        [briefId],
      ),
      many<TranslationRow>(
        `SELECT t.id, t.point_id, p.label, p.ord AS point_ord, t.language_code, t.attempt,
                t.text_native, t.question_native, t.text_back, t.question_back,
                t.drift_verdict, t.drift_note, t.is_current, t.created_at
         FROM translations t
         JOIN points p ON p.id = t.point_id
         WHERE p.brief_id = $1
         ORDER BY p.ord ASC, t.language_code ASC, t.attempt ASC`,
        [briefId],
      ),
      many<DeliveryRow>(
        `SELECT d.id, d.brief_id, d.worker_id, d.access_token, d.status, d.opened_at,
                d.completed_at, w.name, w.role, w.language_code, w.language_name,
                w.is_simulated, w.is_judge_slot, w.ord
         FROM deliveries d
         JOIN workers w ON w.id = d.worker_id
         WHERE d.brief_id = $1
         ORDER BY w.ord ASC`,
        [briefId],
      ),
      many<ResultRow>(
        `SELECT pr.delivery_id, pr.point_id, p.label, pr.round, pr.final_verdict,
                pr.summary, pr.decided_at
         FROM point_results pr
         JOIN points p ON p.id = pr.point_id
         JOIN deliveries d ON d.id = pr.delivery_id
         WHERE d.brief_id = $1
         ORDER BY pr.round ASC, p.ord ASC`,
        [briefId],
      ),
      many<ClarificationRow>(
        `SELECT c.id, c.delivery_id, d.worker_id, w.name AS worker_name, c.point_id,
                p.label, c.round, c.clarification_native, c.clarification_english,
                c.question_native, c.question_english, c.created_at
         FROM clarifications c
         JOIN deliveries d ON d.id = c.delivery_id
         JOIN workers w ON w.id = d.worker_id
         JOIN points p ON p.id = c.point_id
         WHERE d.brief_id = $1
         ORDER BY c.created_at ASC`,
        [briefId],
      ),
      many<ApprovalRow>(
        `SELECT language_code, approved_at FROM translation_approvals WHERE brief_id = $1`,
        [briefId],
      ),
      many<{ language_code: string; language_name: string | null }>(
        `SELECT DISTINCT w.language_code, w.language_name
         FROM workers w
         WHERE w.crew_id = $1 AND w.language_code IS NOT NULL
         UNION
         SELECT DISTINCT t.language_code, w2.language_name
         FROM translations t
         JOIN points p ON p.id = t.point_id
         JOIN workers w2 ON w2.crew_id = $1 AND w2.language_code = t.language_code
         WHERE p.brief_id = $1`,
        [brief.crew_id],
      ),
      many<AnswerRow>(
        `SELECT a.id, a.delivery_id, a.point_id, p.label, p.ord AS point_ord, a.round,
                a.question_text, a.answer_text, a.answer_english, a.via_voice, a.created_at,
                v.grader, v.provider, v.model, v.verdict, v.evidence_quote, v.misunderstanding,
                v.confidence
         FROM answers a
         JOIN points p ON p.id = a.point_id
         JOIN deliveries d ON d.id = a.delivery_id
         LEFT JOIN verdicts v ON v.answer_id = a.id
         WHERE d.brief_id = $1
         ORDER BY p.ord ASC, a.round ASC, v.grader ASC`,
        [briefId],
      ),
    ]);

  const pointDTOs: PointDTO[] = points.map((point) => ({
    id: point.id,
    briefId: point.brief_id,
    ord: point.ord,
    label: point.label,
    text: point.text,
    critical: point.critical,
    keyTerms: point.key_terms ?? [],
    checkQuestion: point.check_question,
    expectedAnswer: point.expected_answer,
    commonMisreadings: asArray<string>(point.common_misreadings),
  }));

  const translationDTOs: TranslationDTO[] = translations.map((translation) => ({
    id: translation.id,
    pointId: translation.point_id,
    label: translation.label,
    languageCode: translation.language_code,
    attempt: translation.attempt,
    textNative: translation.text_native,
    questionNative: translation.question_native,
    textBack: translation.text_back,
    questionBack: translation.question_back,
    driftVerdict: translation.drift_verdict,
    driftNote: translation.drift_note,
    isCurrent: translation.is_current,
    createdAt: iso(translation.created_at) ?? new Date().toISOString(),
  }));

  const approvals: ApprovalDTO[] = approvalRows.map((row) => ({
    languageCode: row.language_code,
    approvedAt: iso(row.approved_at) ?? new Date().toISOString(),
  }));
  const approvalByCode = new Map(approvals.map((approval) => [approval.languageCode, approval]));
  const pointsById = new Map(points.map((point) => [point.id, point]));

  const codes = new Set<string>();
  for (const row of languageRows) {
    if (row.language_code) codes.add(row.language_code);
  }
  for (const translation of translations) codes.add(translation.language_code);

  const orderedCodes = [...codes].sort((a, b) => languageOrder(a) - languageOrder(b));
  const languages: LanguageStateDTO[] = orderedCodes.map((code) => {
    const info = languageByCode(code);
    const approval = approvalByCode.get(code);
    const current = translations.filter(
      (translation) => translation.language_code === code && translation.is_current,
    );
    const serious = current.filter(
      (translation) =>
        translation.drift_verdict !== null && isSeriousDrift(translation.drift_verdict),
    );
    const seriousOnCritical = serious.filter((translation) => {
      const point = pointsById.get(translation.point_id);
      return point?.critical === true;
    });

    let status: LanguageStateDTO["status"];
    if (approval) status = "approved";
    else if (current.length === 0) status = "pending";
    else if (seriousOnCritical.length > 0) status = "needs_approval";
    else if (serious.length > 0) status = "warning";
    else if (current.every((translation) => translation.drift_verdict !== null)) status = "verified";
    else status = "translated";

    return {
      code,
      name: info?.name ?? code,
      nativeName: info?.nativeName ?? code,
      dir: info?.dir ?? "ltr",
      demo: info?.demo === true,
      status,
      approvedAt: approval?.approvedAt ?? null,
      driftedLabels: serious.map((translation) => translation.label),
      retried: translations.some(
        (translation) => translation.language_code === code && translation.attempt > 1,
      ),
      verifiedCount: current.filter(
        (translation) =>
          translation.drift_verdict === "match" || translation.drift_verdict === "minor_drift",
      ).length,
      total: points.length,
    };
  });

  const resultsByDelivery = new Map<string, ResultRow[]>();
  for (const row of results) {
    const list = resultsByDelivery.get(row.delivery_id) ?? [];
    list.push(row);
    resultsByDelivery.set(row.delivery_id, list);
  }

  const answersByDelivery = latestAnswerDetails(answerRows, results);

  const deliveriesDTO: DeliveryBoardDTO[] = deliveries.map((delivery) => {
    const rounds = resultsByDelivery.get(delivery.id) ?? [];
    const latest = new Map<string, ResultRow>();
    for (const row of rounds) latest.set(row.point_id, row);
    const latestRows = [...latest.values()];
    return {
      deliveryId: delivery.id,
      briefId: delivery.brief_id,
      workerId: delivery.worker_id,
      workerName: delivery.name,
      role: delivery.role,
      languageCode: delivery.language_code,
      languageName: delivery.language_name,
      isSimulated: delivery.is_simulated,
      isJudgeSlot: delivery.is_judge_slot,
      ord: delivery.ord,
      status: delivery.status,
      accessToken: delivery.access_token,
      openedAt: iso(delivery.opened_at),
      completedAt: iso(delivery.completed_at),
      counts: {
        understood: latestRows.filter((row) => row.final_verdict === "understood").length,
        misunderstood: latestRows.filter((row) => row.final_verdict === "misunderstood").length,
        unclear: latestRows.filter((row) => row.final_verdict === "unclear").length,
        checked: latestRows.length,
      },
      latestRound: rounds.length > 0 ? Math.max(...rounds.map((row) => row.round)) : null,
      results: rounds.map(
        (row): PointResultDTO => ({
          deliveryId: row.delivery_id,
          pointId: row.point_id,
          label: row.label,
          round: row.round,
          finalVerdict: row.final_verdict,
          summary: row.summary,
          decidedAt: iso(row.decided_at) ?? new Date().toISOString(),
        }),
      ),
      answers: answersByDelivery.get(delivery.id) ?? [],
    };
  });

  const clarificationsDTO: ClarificationDTO[] = clarifications.map((row) => ({
    id: row.id,
    deliveryId: row.delivery_id,
    workerId: row.worker_id,
    workerName: row.worker_name,
    pointId: row.point_id,
    label: row.label,
    round: row.round,
    clarificationNative: row.clarification_native,
    clarificationEnglish: row.clarification_english,
    questionNative: row.question_native,
    questionEnglish: row.question_english,
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
  }));

  return {
    brief: briefDto(brief),
    points: pointDTOs,
    translations: translationDTOs,
    languages,
    deliveries: deliveriesDTO,
    clarifications: clarificationsDTO,
    approvals,
    failures,
    pending: deliveriesDTO.some(
      (delivery) => !delivery.isJudgeSlot && delivery.status !== "cleared",
    ),
    recorded: brief.source === "recorded",
  };
}

function languageOrder(code: string): number {
  const index = LANGUAGES.findIndex((language) => language.code === code);
  return index === -1 ? LANGUAGES.length + 1 : index;
}

/**
 * The drawer shows only the most recent round per point; older rounds remain in
 * `results` so the clarification history stays visible.
 */
function latestAnswerDetails(
  rows: readonly AnswerRow[],
  results: readonly ResultRow[],
): Map<string, AnswerDetailDTO[]> {
  const resultByKey = new Map(
    results.map((result) => [
      `${result.delivery_id}:${result.point_id}:${result.round}`,
      result,
    ]),
  );

  const grouped = new Map<string, Map<number, AnswerRow[]>>();
  for (const row of rows) {
    const key = `${row.delivery_id}:${row.point_id}`;
    const rounds = grouped.get(key) ?? new Map<number, AnswerRow[]>();
    const list = rounds.get(row.round) ?? [];
    list.push(row);
    rounds.set(row.round, list);
    grouped.set(key, rounds);
  }

  const byDelivery = new Map<string, AnswerDetailDTO[]>();
  for (const rounds of grouped.values()) {
    const latestRound = Math.max(...rounds.keys());
    const latest = rounds.get(latestRound) ?? [];
    const first = latest[0];
    if (!first) continue;
    const result = resultByKey.get(`${first.delivery_id}:${first.point_id}:${latestRound}`);
    const grader = (name: "A" | "B"): GraderDetailDTO | null => {
      const row = latest.find((candidate) => candidate.grader === name);
      if (!row || !row.verdict) return null;
      const confidence = row.confidence === null ? Number.NaN : Number(row.confidence);
      return {
        grader: name,
        provider: (row.provider ?? "openai") as GraderDetailDTO["provider"],
        model: row.model ?? "",
        verdict: row.verdict,
        evidenceQuote: row.evidence_quote,
        misunderstanding: row.misunderstanding,
        confidence: Number.isFinite(confidence) ? confidence : null,
      };
    };

    const detail: AnswerDetailDTO = {
      pointId: first.point_id,
      label: first.label,
      round: latestRound,
      questionText: first.question_text,
      answerText: first.answer_text,
      answerEnglish: first.answer_english,
      viaVoice: first.via_voice,
      createdAt: iso(first.created_at) ?? new Date().toISOString(),
      graderA: grader("A"),
      graderB: grader("B"),
      finalVerdict: result?.final_verdict ?? null,
      summary: result?.summary ?? null,
      decidedAt: iso(result?.decided_at ?? null),
    };

    const list = byDelivery.get(first.delivery_id) ?? [];
    list.push(detail);
    byDelivery.set(first.delivery_id, list);
  }

  for (const list of byDelivery.values()) {
    list.sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  }
  return byDelivery;
}

export type BriefLanguage = LanguageInfo & { code: string };

/** Distinct briefing languages, in the canonical picker order. */
export async function briefLanguages(crewId: string, briefId: string): Promise<BriefLanguage[]> {
  const rows = await many<{ language_code: string }>(
    `SELECT language_code FROM (
       SELECT w.language_code
       FROM workers w
       WHERE w.crew_id = $1 AND w.language_code IS NOT NULL
       UNION
       SELECT t.language_code
       FROM translations t
       JOIN points p ON p.id = t.point_id
       WHERE p.brief_id = $2
     ) codes
     ORDER BY language_code`,
    [crewId, briefId],
  );
  const seen = new Set<string>();
  const languages: BriefLanguage[] = [];
  for (const row of rows) {
    const language = languageByCode(row.language_code);
    if (!language || seen.has(language.code)) continue;
    seen.add(language.code);
    languages.push(language);
  }
  return languages.sort((a, b) => languageOrder(a.code) - languageOrder(b.code));
}
