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

export function isFinalVerdict(value: string): value is FinalVerdict {
  return value === "understood" || value === "misunderstood" || value === "unclear";
}

export function isGraderVerdict(value: string): value is GraderVerdict {
  return isFinalVerdict(value);
}
