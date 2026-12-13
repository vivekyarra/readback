export const SEED_BRIEF_TEXT =
  "Aisle 4 is closed all shift — a racking beam is damaged. Use route B along the dock wall. Anyone handling the blue solvent drums wears nitrile gloves and goggles. Report any leak to me before cleaning it.";

/** Fixed IDs used by the read-only template data in migrations 0003 and 0004. */
export const TEMPLATE_CREW_ID = "00000000-0000-0000-0000-000000000001";
export const RECORDED_BRIEF_ID = "00000000-0000-0000-0000-000000000002";
export const RECORDED_CREW_ID = "00000000-0000-0000-0000-000000000003";

/** Kept as a readable alias for the sample-history template crew. */
export const SAMPLE_CREW_ID = TEMPLATE_CREW_ID;
export const SAMPLE_CREW_NAME = "Sample site history (synthetic)";

export const SCHEMA_VERSION = "0004";

export const LIMITS = {
  instructionMin: 10,
  instructionMax: 600,
  answerMin: 1,
  answerMax: 400,
  maxPoints: 6,
  maxWorkers: 8,
  maxClarificationRounds: 4,
  aiTimeoutMs: 24_000,
  stageTimeoutMs: 55_000,
} as const;

export const PROVIDERS = ["anthropic", "google", "openai"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Event types written by the app. The DB deliberately keeps this as plain text. */
export const EVENT_TYPES = [
  "crew_created",
  "brief_created",
  "points_split",
  "ambiguity_flagged",
  "translated",
  "drift_detected",
  "translation_retried",
  "translation_verified",
  "translation_approved_unverified",
  "brief_sent",
  "delivery_opened",
  "answer_submitted",
  "graded",
  "worker_cleared",
  "followup_needed",
  "clarification_sent",
  "recorded_run_shown",
  "insight_generated",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];
