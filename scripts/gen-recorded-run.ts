import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

import {
  DEMO_WORKERS,
  JUDGE_WORKER,
  SEED_ANSWERS,
  SEED_CLARIFICATIONS,
  SEED_POINTS,
  SEED_TRANSLATIONS,
} from "../shared/demo";
import { RECORDED_CREW_ID, SEED_BRIEF_TEXT } from "../shared/constants";
import { creditsFor, modelForStage, type StageName } from "../shared/models";
import { finalVerdict } from "../shared/verdict";
import {
  deterministicToken,
  deterministicUuid,
  insertStatements,
  sqlBool,
  sqlJson,
  sqlNullableString,
  sqlNumber,
  sqlString,
  sqlTextArray,
  sqlTimestamp,
} from "./lib/sql";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUTPUT = resolve(ROOT, "netlify/database/migrations/0004_recorded_run.sql");

const BRIEF_ID = "00000000-0000-0000-0000-000000000002";
const CREW_CREATED = new Date("2026-12-12T05:55:00Z");
const BRIEF_CREATED = new Date("2026-12-12T05:58:00Z");
const BRIEF_SENT = new Date("2026-12-12T06:00:00Z");
const TRANSLATED_AT = new Date("2026-12-12T05:58:45Z");
const RETRY_AT = new Date("2026-12-12T05:59:12Z");

type CallRow = {
  at: string;
  stage: StageName;
  modelId?: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  isFallback?: boolean;
  fromCache?: boolean;
  error?: string;
};

function crewRow(): string {
  return [
    sqlString(RECORDED_CREW_ID) + "::uuid",
    sqlString("Recorded seed run (template)"),
    sqlString("warehouse"),
    sqlString("Sam Patel"),
    sqlString("template-disabled"),
    sqlBool(true),
    sqlTimestamp(CREW_CREATED),
  ].join(", ");
}

function workerRows(): string[] {
  return DEMO_WORKERS.map((worker) => {
    const id = deterministicUuid("recorded-worker", worker.key);
    return [
      sqlString(id) + "::uuid",
      sqlString(RECORDED_CREW_ID) + "::uuid",
      sqlString(worker.name),
      sqlString(worker.role),
      sqlString(worker.languageCode),
      sqlString(worker.languageName),
      sqlBool(true),
      sqlBool(false),
      sqlString(worker.simProfile),
      sqlNumber(worker.ord),
      sqlTimestamp(CREW_CREATED),
    ].join(", ");
  }).concat(
    [
      sqlString(deterministicUuid("recorded-worker", "judge")) + "::uuid",
      sqlString(RECORDED_CREW_ID) + "::uuid",
      sqlString(JUDGE_WORKER.name),
      sqlString(JUDGE_WORKER.role),
      "NULL",
      "NULL",
      sqlBool(false),
      sqlBool(true),
      "NULL",
      sqlNumber(JUDGE_WORKER.ord),
      sqlTimestamp(CREW_CREATED),
    ].join(", "),
  );
}

function briefRow(): string {
  return [
    sqlString(BRIEF_ID) + "::uuid",
    sqlString(RECORDED_CREW_ID) + "::uuid",
    sqlString(SEED_BRIEF_TEXT),
    sqlString("sent") + "::brief_status",
    sqlBool(true),
    sqlString("recorded"),
    sqlJson([]),
    "NULL",
    sqlTimestamp(BRIEF_CREATED),
    sqlTimestamp(BRIEF_SENT),
  ].join(", ");
}

function pointRows(): string[] {
  return SEED_POINTS.map((point, index) =>
    [
      sqlString(pointId(point.label)) + "::uuid",
      sqlString(BRIEF_ID) + "::uuid",
      sqlNumber(index + 1),
      sqlString(point.label),
      sqlString(point.text),
      sqlBool(point.critical),
      sqlTextArray(point.keyTerms),
      sqlString(point.checkQuestion),
      sqlString(point.expectedAnswer),
      sqlJson(point.commonMisreadings),
    ].join(", "),
  );
}

function translationRows(): string[] {
  return SEED_TRANSLATIONS.map((translation) => {
    const at = translation.attempt === 1 ? TRANSLATED_AT : RETRY_AT;
    return [
      sqlString(deterministicUuid("recorded-translation", translation.label, translation.languageCode, translation.attempt)) + "::uuid",
      sqlString(pointId(translation.label)) + "::uuid",
      sqlString(translation.languageCode),
      sqlNumber(translation.attempt),
      sqlString(translation.textNative),
      sqlString(translation.questionNative),
      sqlString(translation.textBack),
      sqlString(translation.questionBack),
      sqlString(translation.driftVerdict),
      sqlNullableString(translation.driftNote || null),
      sqlBool(translation.isCurrent),
      sqlTimestamp(at),
    ].join(", ");
  });
}

function workerId(key: string): string {
  return deterministicUuid("recorded-worker", key);
}

function deliveryId(key: string): string {
  return deterministicUuid("recorded-delivery", key);
}

function pointId(label: string): string {
  return deterministicUuid("recorded-point", label);
}

function answerId(workerKey: string, label: string, round: number): string {
  return deterministicUuid("recorded-answer", workerKey, label, round);
}

function deliveryRows(): string[] {
  const statuses: Record<string, { status: string; opened: Date | null; completed: Date | null }> = {
    ramon: {
      status: "cleared",
      opened: new Date("2026-12-12T06:00:40Z"),
      completed: new Date("2026-12-12T06:04:45Z"),
    },
    maricel: {
      status: "cleared",
      opened: new Date("2026-12-12T06:01:00Z"),
      completed: new Date("2026-12-12T06:01:45Z"),
    },
    arjun: {
      status: "cleared",
      opened: new Date("2026-12-12T06:01:30Z"),
      completed: new Date("2026-12-12T06:05:00Z"),
    },
    minh: {
      status: "cleared",
      opened: new Date("2026-12-12T06:02:00Z"),
      completed: new Date("2026-12-12T06:02:45Z"),
    },
    judge: { status: "sent", opened: null, completed: null },
  };
  return Object.entries(statuses).map(([key, state]) =>
    [
      sqlString(deliveryId(key)) + "::uuid",
      sqlString(BRIEF_ID) + "::uuid",
      sqlString(workerId(key)) + "::uuid",
      sqlString(deterministicToken("recorded", key)),
      sqlString(state.status) + "::delivery_status",
      state.opened ? sqlTimestamp(state.opened) : "NULL",
      state.completed ? sqlTimestamp(state.completed) : "NULL",
    ].join(", "),
  );
}

function answerRows(): string[] {
  const base: Record<string, number> = {
    ramon: 10,
    maricel: 40,
    arjun: 70,
    minh: 100,
  };
  return SEED_ANSWERS.map((answer) => {
    const seconds = (base[answer.workerKey] ?? 0) + answer.round * 15;
    const at = new Date(BRIEF_SENT.getTime() + seconds * 1000);
    return [
      sqlString(answerId(answer.workerKey, answer.label, answer.round)) + "::uuid",
      sqlString(deliveryId(answer.workerKey)) + "::uuid",
      sqlString(pointId(answer.label)) + "::uuid",
      sqlNumber(answer.round),
      sqlString(answer.questionText),
      sqlString(answer.answerText),
      sqlString(answer.answerEnglish),
      sqlBool(answer.viaVoice),
      sqlTimestamp(at),
    ].join(", ");
  });
}

function verdictRows(): string[] {
  const rows: string[] = [];
  for (const answer of SEED_ANSWERS) {
    answer.verdicts.forEach((verdict, index) => {
      const at = new Date(
        BRIEF_SENT.getTime() +
          ((answer.workerKey === "ramon" ? 10 : answer.workerKey === "maricel" ? 40 : answer.workerKey === "arjun" ? 70 : 100) +
            answer.round * 15 +
            index +
            1) *
            1000,
      );
      rows.push(
        [
          sqlString(deterministicUuid("recorded-verdict", answer.workerKey, answer.label, answer.round, verdict.grader)) + "::uuid",
          sqlString(answerId(answer.workerKey, answer.label, answer.round)) + "::uuid",
          sqlString(verdict.grader),
          sqlString(verdict.provider),
          sqlString(verdict.model),
          sqlString(verdict.verdict),
          sqlNullableString(verdict.evidenceQuote),
          sqlNullableString(verdict.misunderstanding),
          sqlNumber(verdict.confidence),
          sqlTimestamp(at),
        ].join(", "),
      );
    });
  }
  return rows;
}

function resultsRows(): string[] {
  const rows: string[] = [];
  for (const answer of SEED_ANSWERS) {
    const [a, b] = answer.verdicts;
    const decision = finalVerdict(a.verdict, b.verdict);
    const at = new Date(
      BRIEF_SENT.getTime() +
        ((answer.workerKey === "ramon" ? 10 : answer.workerKey === "maricel" ? 40 : answer.workerKey === "arjun" ? 70 : 100) +
          answer.round * 15 +
          8) *
          1000,
    );
    rows.push(
      [
        sqlString(deliveryId(answer.workerKey)) + "::uuid",
        sqlString(pointId(answer.label)) + "::uuid",
        sqlNumber(answer.round),
        sqlString(decision.verdict),
        sqlNullableString(a.misunderstanding ?? b.misunderstanding ?? null),
        sqlTimestamp(at),
      ].join(", "),
    );
  }
  return rows;
}

function clarificationRows(): string[] {
  return SEED_CLARIFICATIONS.map((clarification) =>
    [
      sqlString(deterministicUuid("recorded-clarification", clarification.workerKey, clarification.label)) + "::uuid",
      sqlString(deliveryId(clarification.workerKey)) + "::uuid",
      sqlString(pointId(clarification.label)) + "::uuid",
      sqlNumber(clarification.round),
      sqlString(clarification.clarificationNative),
      sqlString(clarification.clarificationEnglish),
      sqlString(clarification.questionNative),
      sqlString(clarification.questionEnglish),
      sqlTimestamp(new Date("2026-12-12T06:03:05Z")),
    ].join(", "),
  );
}

function callRows(): string[][] {
  const calls: CallRow[] = [
    { at: "2026-12-12T05:58:20Z", stage: "split", latencyMs: 1820, inputTokens: 420, outputTokens: 510 },
    { at: "2026-12-12T05:58:40Z", stage: "translate", latencyMs: 1240, inputTokens: 280, outputTokens: 360 },
    { at: "2026-12-12T05:58:42Z", stage: "translate", latencyMs: 1390, inputTokens: 280, outputTokens: 390 },
    { at: "2026-12-12T05:58:44Z", stage: "translate", latencyMs: 1180, inputTokens: 280, outputTokens: 350 },
    { at: "2026-12-12T05:58:46Z", stage: "translate", latencyMs: 1510, inputTokens: 280, outputTokens: 410 },
    { at: "2026-12-12T05:59:12Z", stage: "translate", latencyMs: 1100, inputTokens: 320, outputTokens: 380 },
    { at: "2026-12-12T05:59:20Z", stage: "backtranslate", latencyMs: 880, inputTokens: 220, outputTokens: 250 },
    { at: "2026-12-12T05:59:22Z", stage: "backtranslate", latencyMs: 910, inputTokens: 220, outputTokens: 260 },
    { at: "2026-12-12T05:59:24Z", stage: "backtranslate", latencyMs: 840, inputTokens: 220, outputTokens: 240 },
    { at: "2026-12-12T05:59:26Z", stage: "backtranslate", latencyMs: 960, inputTokens: 220, outputTokens: 270 },
    { at: "2026-12-12T05:59:45Z", stage: "compare", latencyMs: 740, inputTokens: 380, outputTokens: 170 },
    { at: "2026-12-12T05:59:47Z", stage: "compare", latencyMs: 690, inputTokens: 390, outputTokens: 180 },
    { at: "2026-12-12T05:59:49Z", stage: "compare", latencyMs: 810, inputTokens: 410, outputTokens: 200 },
    { at: "2026-12-12T05:59:51Z", stage: "compare", latencyMs: 720, inputTokens: 370, outputTokens: 160 },
    { at: "2026-12-12T06:01:20Z", stage: "grade_a", latencyMs: 840, inputTokens: 760, outputTokens: 260 },
    { at: "2026-12-12T06:01:21Z", stage: "grade_b", latencyMs: 780, inputTokens: 700, outputTokens: 250 },
    { at: "2026-12-12T06:01:50Z", stage: "grade_a", latencyMs: 790, inputTokens: 750, outputTokens: 240 },
    { at: "2026-12-12T06:01:51Z", stage: "grade_b", latencyMs: 830, inputTokens: 710, outputTokens: 245 },
    { at: "2026-12-12T06:02:20Z", stage: "grade_a", latencyMs: 880, inputTokens: 770, outputTokens: 280 },
    { at: "2026-12-12T06:02:21Z", stage: "grade_b", latencyMs: 900, inputTokens: 720, outputTokens: 265 },
    { at: "2026-12-12T06:02:50Z", stage: "grade_a", latencyMs: 760, inputTokens: 740, outputTokens: 230 },
    { at: "2026-12-12T06:02:51Z", stage: "grade_b", latencyMs: 800, inputTokens: 690, outputTokens: 235 },
    { at: "2026-12-12T06:03:05Z", stage: "clarify", latencyMs: 1320, inputTokens: 320, outputTokens: 140 },
    { at: "2026-12-12T06:03:15Z", stage: "clarify", latencyMs: 1260, inputTokens: 330, outputTokens: 150 },
    { at: "2026-12-12T06:04:30Z", stage: "grade_a", latencyMs: 810, inputTokens: 720, outputTokens: 230 },
    { at: "2026-12-12T06:04:31Z", stage: "grade_b", latencyMs: 790, inputTokens: 700, outputTokens: 225 },
    { at: "2026-12-12T06:04:50Z", stage: "grade_a", latencyMs: 770, inputTokens: 710, outputTokens: 220 },
    { at: "2026-12-12T06:04:51Z", stage: "grade_b", latencyMs: 830, inputTokens: 690, outputTokens: 215 },
  ];

  return calls.map((call) => {
    const plan = modelForStage(call.stage);
    const modelId = call.modelId ?? plan.primary;
    return [
      sqlString(RECORDED_CREW_ID) + "::uuid",
      sqlString(BRIEF_ID) + "::uuid",
      sqlString(call.stage),
      sqlString(modelId === "gpt-5.4-nano" || modelId === "gpt-5.4-mini" ? "openai" : modelId.startsWith("gemini") ? "google" : "anthropic"),
      sqlString(modelId),
      sqlNumber(call.latencyMs),
      sqlNumber(call.inputTokens),
      sqlNumber(call.outputTokens),
      sqlBool(true),
      sqlBool(call.isFallback ?? false),
      sqlBool(call.fromCache ?? false),
      sqlNumber(creditsFor(modelId, call.inputTokens, call.outputTokens)),
      sqlNullableString(call.error ?? null),
      sqlTimestamp(new Date(call.at)),
    ];
  });
}

export function generateRecordedRunSql(): string {
  const sections: string[] = [];
  sections.push(`-- Readback · 0004_recorded_run
-- GENERATED FILE — do not edit by hand.
-- Run \`npm run db:fixtures\` after changing shared/demo.ts.
--
-- Template crew for the recorded fallback run. The API copies this run into a
-- visitor's crew (source = 'recorded') when live AI is unavailable. It is
-- labelled "Recorded demo run" everywhere; it never claims to be a live result.

INSERT INTO crews (id, name, site_type, supervisor, owner_token, is_template, created_at) VALUES
  (${crewRow()})
ON CONFLICT (id) DO NOTHING;

INSERT INTO workers (id, crew_id, name, role, language_code, language_name, is_simulated, is_judge_slot, sim_profile, ord, created_at) VALUES
${workerRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO briefs (id, crew_id, original_text, status, is_seed, source, ambiguities, error, created_at, sent_at) VALUES
  (${briefRow()})
ON CONFLICT (id) DO NOTHING;

INSERT INTO points (id, brief_id, ord, label, text, critical, key_terms, check_question, expected_answer, common_misreadings) VALUES
${pointRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO translations (id, point_id, language_code, attempt, text_native, question_native, text_back, question_back, drift_verdict, drift_note, is_current, created_at) VALUES
${translationRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (point_id, language_code, attempt) DO NOTHING;

INSERT INTO deliveries (id, brief_id, worker_id, access_token, status, opened_at, completed_at) VALUES
${deliveryRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO answers (id, delivery_id, point_id, round, question_text, answer_text, answer_english, via_voice, created_at) VALUES
${answerRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO verdicts (id, answer_id, grader, provider, model, verdict, evidence_quote, misunderstanding, confidence, created_at) VALUES
${verdictRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO point_results (delivery_id, point_id, round, final_verdict, summary, decided_at) VALUES
${resultsRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (delivery_id, point_id, round) DO NOTHING;

INSERT INTO clarifications (id, delivery_id, point_id, round, clarification_native, clarification_english, question_native, question_english, created_at) VALUES
${clarificationRows().map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

${insertStatements(
  "ai_calls",
  [
    "crew_id",
    "brief_id",
    "stage",
    "provider",
    "model",
    "latency_ms",
    "input_tokens",
    "output_tokens",
    "ok",
    "is_fallback",
    "from_cache",
    "est_credits",
    "error",
    "created_at",
  ],
  callRows(),
  100,
)}

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0004')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
`);

  return sections.join("\n");
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(entry).href === import.meta.url;
}

if (isMain()) {
  const sql = generateRecordedRunSql();
  writeFileSync(OUTPUT, sql, "utf8");
  const existing = readFileSync(OUTPUT, "utf8");
  console.log(`Wrote ${OUTPUT} (${existing.length.toLocaleString()} bytes)`);
}
