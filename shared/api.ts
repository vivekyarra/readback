import type { Provider } from "./constants";
import type { LanguageCode } from "./languages";
import type { DriftVerdictName, FinalVerdict, GraderVerdict } from "./verdict";

/**
 * Wire contracts shared by the Netlify function, the Vite dev middleware and
 * the browser. Dates are ISO strings: nothing outside the server sees a pg
 * `Date` object.
 */

export type BriefStatus =
  | "draft"
  | "split_done"
  | "translated"
  | "verified"
  | "needs_approval"
  | "sent"
  | "failed";

export type DeliveryStatus = "sent" | "opened" | "answered" | "cleared" | "needs_followup";

export type CrewDTO = {
  id: string;
  name: string;
  siteType: string;
  supervisor: string;
  isTemplate: boolean;
  createdAt: string;
};

export type WorkerDTO = {
  id: string;
  crewId: string;
  name: string;
  role: string;
  languageCode: LanguageCode | string | null;
  languageName: string | null;
  isSimulated: boolean;
  isJudgeSlot: boolean;
};

export type BriefDTO = {
  id: string;
  crewId: string;
  originalText: string;
  status: BriefStatus;
  isSeed: boolean;
  source: "live" | "recorded" | "synthetic";
  ambiguities: { phrase: string; questionToSupervisor: string }[];
  error: string | null;
  createdAt: string;
  sentAt: string | null;
};

export type PointDTO = {
  id: string;
  briefId: string;
  ord: number;
  label: string;
  text: string;
  critical: boolean;
  keyTerms: string[];
  checkQuestion: string;
  expectedAnswer: string;
  commonMisreadings: string[];
};

export type TranslationDTO = {
  id: string;
  pointId: string;
  label: string;
  languageCode: string;
  attempt: number;
  textNative: string;
  questionNative: string;
  textBack: string | null;
  questionBack: string | null;
  driftVerdict: DriftVerdictName | null;
  driftNote: string | null;
  isCurrent: boolean;
  createdAt: string;
};

export type LanguageStatus =
  | "pending"
  | "translated"
  | "verified"
  | "warning"
  | "needs_approval"
  | "approved"
  | "failed";

export type LanguageStateDTO = {
  code: string;
  name: string;
  nativeName: string;
  dir: "ltr" | "rtl";
  demo: boolean;
  status: LanguageStatus;
  approvedAt: string | null;
  /** Labels whose current translation carries a serious drift verdict. */
  driftedLabels: string[];
  /** True when at least one point was re-translated after drift. */
  retried: boolean;
  verifiedCount: number;
  total: number;
};

export type PointResultDTO = {
  deliveryId: string;
  pointId: string;
  label: string;
  round: number;
  finalVerdict: FinalVerdict;
  summary: string | null;
  decidedAt: string;
};

export type GraderDetailDTO = {
  grader: "A" | "B";
  provider: Provider;
  model: string;
  verdict: GraderVerdict;
  evidenceQuote: string | null;
  misunderstanding: string | null;
  confidence: number | null;
};

/** Supervisor-only view of one answer, with both graders kept separate. */
export type AnswerDetailDTO = {
  pointId: string;
  label: string;
  round: number;
  questionText: string;
  answerText: string;
  answerEnglish: string | null;
  viaVoice: boolean;
  createdAt: string;
  graderA: GraderDetailDTO | null;
  graderB: GraderDetailDTO | null;
  finalVerdict: FinalVerdict | null;
  summary: string | null;
  decidedAt: string | null;
};

export type DeliveryBoardDTO = {
  deliveryId: string;
  briefId: string;
  workerId: string;
  workerName: string;
  role: string;
  languageCode: string | null;
  languageName: string | null;
  isSimulated: boolean;
  isJudgeSlot: boolean;
  ord: number;
  status: DeliveryStatus;
  accessToken: string;
  openedAt: string | null;
  completedAt: string | null;
  counts: {
    understood: number;
    misunderstood: number;
    unclear: number;
    checked: number;
  };
  latestRound: number | null;
  /** Every round, oldest first, so the drawer can show the clarification result. */
  results: PointResultDTO[];
  /** Latest answer per point, with each grader's verdict and evidence. */
  answers: AnswerDetailDTO[];
};

export type ClarificationDTO = {
  id: string;
  deliveryId: string;
  workerId: string;
  workerName: string;
  pointId: string;
  label: string;
  round: number;
  clarificationNative: string;
  clarificationEnglish: string;
  questionNative: string;
  questionEnglish: string;
  createdAt: string;
};

export type ApprovalDTO = {
  languageCode: string;
  approvedAt: string;
};

export type StageFailureDTO = {
  stage: string;
  languageCode: string | null;
  message: string;
};

export type BriefStateDTO = {
  brief: BriefDTO;
  points: PointDTO[];
  translations: TranslationDTO[];
  languages: LanguageStateDTO[];
  deliveries: DeliveryBoardDTO[];
  clarifications: ClarificationDTO[];
  approvals: ApprovalDTO[];
  /** Present only on a stage response, and cleared on the next GET. */
  failures: StageFailureDTO[];
  /** True while a non-judge worker still has an unanswered or open delivery. */
  pending: boolean;
  recorded: boolean;
};

export type CrewStateDTO = {
  crew: CrewDTO;
  workers: WorkerDTO[];
  briefs: BriefDTO[];
};

export type CreateCrewResponse = {
  crewId: string;
  crewToken: string;
  briefId: string;
};

export type CreateBriefRequest = {
  crewId: string;
  text: string;
};

export type ApproveRequest = {
  languageCode: string;
};

export type HealthDTO = {
  db: "ok" | "down";
  migrations: string | null;
  gateway: Record<Provider, boolean>;
  ai: {
    creditsUsed: number;
    creditCap: number;
    mode: "normal" | "soft" | "hard" | "off";
  };
  /** True when no provider is configured, so the console offers the recorded run. */
  demoMode: boolean;
  service: "readback";
  at: string;
};

export type ApiErrorPayload = {
  error: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
};

export type GradeRequest = {
  round: number;
  answers: { pointId: string; text: string; viaVoice?: boolean }[];
};

export type GradeResponse = {
  state: BriefStateDTO;
  worker: {
    status: DeliveryStatus;
    points: {
      pointId: string;
      label: string;
      understood: boolean;
      clarification: ClarificationDTO | null;
    }[];
  };
};

export type WorkerLanguageDTO = {
  code: string;
  name: string;
  nativeName: string;
  dir: "ltr" | "rtl";
  speech: string;
};

export type WorkerPointDTO = {
  pointId: string;
  label: string;
  /** The instruction text in the worker's language. */
  textNative: string;
  /** The question for the round this point is on (clarification question after round 1). */
  questionNative: string;
  critical: boolean;
  round: number;
  answered: boolean;
  answerText: string | null;
  /** Set when the current question came from a supervisor clarification. */
  clarificationId: string | null;
  understood: boolean;
};

/**
 * The worker page never receives grader verdicts, evidence or other workers'
 * data. It only knows: the briefing, the questions still to answer, and whether
 * the supervisor has clarified something.
 */
export type WorkerViewDTO = {
  crew: { id: string; name: string; supervisor: string };
  briefId: string;
  deliveryId: string;
  workerId: string;
  workerName: string;
  role: string;
  language: WorkerLanguageDTO | null;
  canChooseLanguage: boolean;
  status: DeliveryStatus;
  /** The round the worker is answering, or the last answered round. */
  round: number;
  points: WorkerPointDTO[];
  clarifications: ClarificationDTO[];
  allUnderstood: boolean;
  /** True when a supervisor clarification is waiting to be answered. */
  pendingClarification: boolean;
  /** True when the answers are stored but the two graders have not finished. */
  checking: boolean;
  recorded: boolean;
  sentAt: string | null;
};

export type WorkerAnswerRequest = {
  round: number;
  answers: { pointId: string; text: string; viaVoice?: boolean }[];
};

export type WorkerAnswerResponse = {
  worker: WorkerViewDTO;
};

export type WorkerLanguageRequest = {
  languageCode: string;
};

export type WorkerLanguageResponse = {
  worker: WorkerViewDTO;
};

export type TranscribeRequest = {
  audioBase64: string;
  mime: string;
};

export type TranscribeResponse = {
  text: string;
};

export type LedgerCellDTO = {
  pointId: string;
  label: string;
  finalVerdict: FinalVerdict | null;
  round: number | null;
  decidedAt: string | null;
};

export type LedgerRowDTO = {
  workerId: string;
  name: string;
  role: string;
  languageCode: string | null;
  languageName: string | null;
  isSimulated: boolean;
  isJudgeSlot: boolean;
  ord: number;
  deliveryId: string | null;
  status: DeliveryStatus | null;
  cells: LedgerCellDTO[];
};

export type LedgerEventDTO = {
  id: string;
  briefId: string | null;
  workerId: string | null;
  actor: string;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string | null;
  hash: string | null;
  createdAt: string;
};

export type ChainIntegrityDTO = {
  ok: boolean;
  checked: number;
  brokenAt: number | null;
  reason: "prev_hash_mismatch" | "hash_mismatch" | "missing_hash" | null;
};

/** The per-point proof-of-understanding matrix plus the crew's event chain. */
export type LedgerDTO = {
  crew: CrewDTO;
  brief: BriefDTO | null;
  points: { id: string; label: string; text: string; critical: boolean }[];
  workers: LedgerRowDTO[];
  events: LedgerEventDTO[];
  integrity: ChainIntegrityDTO;
  generatedAt: string;
};

export type SuggestionDTO = {
  term: string;
  whyItFails: string;
  betterEnglish: string;
  betterNative: string;
};

export type TermFailureDTO = {
  term: string;
  failures: number;
  total: number;
  rate: number;
  lastSeen: string | null;
};

export type LanguageInsightDTO = {
  languageCode: string;
  languageName: string;
  comprehension: {
    total: number;
    understood: number;
    misunderstood: number;
    unclear: number;
    rate: number;
  };
  drift: { drifted: number; total: number; rate: number };
  terms: TermFailureDTO[];
  examples: string[];
  /** Daily failure counts for the last 30 days, oldest first. */
  trend: number[];
  suggestions: SuggestionDTO[];
};

export type InsightsDTO = {
  crew: CrewDTO;
  /** True because the numbers include the synthetic sample-history crew. */
  includesSampleHistory: boolean;
  sampleCrewName: string;
  languages: LanguageInsightDTO[];
  totals: { results: number; understood: number; rate: number };
  generatedAt: string;
};

export type SuggestRequest = {
  languageCode: string;
};

export type SuggestResponse = {
  languageCode: string;
  suggestions: SuggestionDTO[];
  cached: boolean;
  credits: number;
};

export type AiCallDTO = {
  id: string;
  briefId: string | null;
  stage: string;
  provider: Provider;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  ok: boolean;
  isFallback: boolean;
  fromCache: boolean;
  estCredits: number;
  error: string | null;
  createdAt: string;
};

export type TableCountDTO = {
  table: string;
  count: number;
};

export type CallsDTO = {
  crew: CrewDTO;
  calls: AiCallDTO[];
  counts: TableCountDTO[];
  generatedAt: string;
};

export function isFinalVerdict(value: string): value is FinalVerdict {
  return value === "understood" || value === "misunderstood" || value === "unclear";
}

export function isGraderVerdict(value: string): value is GraderVerdict {
  return isFinalVerdict(value);
}
