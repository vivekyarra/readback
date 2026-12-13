import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEMO_WORKERS,
  SEED_POINTS,
  demoTranslation,
  type DemoLanguageCode,
  type DemoPointLabel,
} from "../shared/demo";
import { TEMPLATE_CREW_ID } from "../shared/constants";
import type { LanguageCode } from "../shared/languages";
import type { DriftVerdictName } from "../shared/verdict";
import {
  deterministicToken,
  deterministicUuid,
  insertJoinedStatements,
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
const OUTPUT = resolve(ROOT, "netlify/database/migrations/0003_sample_history.sql");

const SAMPLE_BRIEF_TEXT =
  "Aisle 4 is closed all shift — a racking beam is damaged. When operating the reach truck, keep the forks low and sound the horn at every corner. When handling blue solvent drums, wear nitrile gloves and goggles. Report any leak to the supervisor before cleaning it.";

const SYNTH_P2 = {
  label: "P2" as const,
  text: "When operating the reach truck, keep the forks low and sound the horn at every corner.",
  critical: true,
  keyTerms: ["reach truck", "forks low", "horn"],
  checkQuestion:
    "You are driving the reach truck to the back racks. What do you do with the forks and the horn?",
  expectedAnswer:
    "Keep the forks low and sound the horn at every corner while driving the reach truck.",
  commonMisreadings: [
    "Treats “reach truck” as any truck and uses the wrong equipment.",
    "Drives with the forks raised.",
  ],
} as const;

const P2_TRANSLATIONS: Record<
  DemoLanguageCode,
  { textNative: string; questionNative: string; textBack: string; questionBack: string }
> = {
  es: {
    textNative:
      "Al operar la reach truck, mantén las horquillas bajas y toca la bocina en cada esquina.",
    questionNative:
      "Vas en la reach truck a los estantes de atrás. ¿Qué haces con las horquillas y la bocina?",
    textBack:
      "When operating the reach truck, keep the forks low and sound the horn at every corner.",
    questionBack:
      "You are driving the reach truck to the back racks. What do you do with the forks and the horn?",
  },
  tl: {
    textNative:
      "Kapag nagmamaneho ng reach truck, panatilihing mababa ang mga fork at busina sa bawat kanto.",
    questionNative:
      "Nagmamaneho ka ng reach truck papunta sa likod na rack. Ano ang gagawin mo sa fork at busina?",
    textBack:
      "When driving a reach truck, keep the forks low and honk at every corner.",
    questionBack:
      "You are driving the reach truck to the back racks. What do you do with the forks and the horn?",
  },
  ne: {
    textNative:
      "रिच ट्रक चलाउँदा काँटा तल राख्नुहोस् र हरेक मोडमा हर्न बजाउनुहोस्।",
    questionNative:
      "तपाईं रिच ट्रक चलाएर पछाडिका र्याकमा जाँदै हुनुहुन्छ। काँटा र हर्नको बारेमा के गर्नुहुन्छ?",
    textBack:
      "When driving the reach truck, keep the forks low and sound the horn at every turn.",
    questionBack:
      "You are driving the reach truck to the back racks. What do you do about the forks and the horn?",
  },
  vi: {
    textNative:
      "Khi vận hành xe nâng reach truck, giữ càng nâng thấp và bấm còi ở mỗi góc.",
    questionNative:
      "Bạn lái xe nâng reach truck đến các kệ phía sau. Bạn làm gì với càng nâng và còi?",
    textBack:
      "When operating the reach truck, keep the forks low and press the horn at every corner.",
    questionBack:
      "You drive the reach truck to the back racks. What do you do with the forks and the horn?",
  },
};

const P2_DRIFT_TL = {
  textNative:
    "Kapag nagmamaneho ng truck, panatilihing mababa ang mga fork at busina sa bawat kanto.",
  textBack: "When driving a truck, keep the forks low and honk at every corner.",
  note: "“reach” disappeared from “reach truck”; a worker could picture a different vehicle.",
};

type SyncWorker = {
  key: string;
  name: string;
  role: string;
  languageCode: LanguageCode;
  languageName: string;
  ord: number;
};

const CORE: SyncWorker[] = DEMO_WORKERS.map((worker) => ({
  key: worker.key,
  name: worker.name,
  role: worker.role,
  languageCode: worker.languageCode,
  languageName: worker.languageName,
  ord: worker.ord,
}));

const ROTATING: SyncWorker[] = [
  { key: "luis", name: "Luis Herrera", role: "Forklift operator", languageCode: "es", languageName: "Spanish", ord: 4 },
  { key: "gloria", name: "Gloria Mendoza", role: "Picker", languageCode: "es", languageName: "Spanish", ord: 5 },
  { key: "jomar", name: "Jomar Reyes", role: "Loader", languageCode: "tl", languageName: "Tagalog", ord: 6 },
  { key: "sita", name: "Sita Gurung", role: "Loader", languageCode: "ne", languageName: "Nepali", ord: 7 },
  { key: "lan", name: "Trần Thị Lan", role: "Reach-truck driver", languageCode: "vi", languageName: "Vietnamese", ord: 8 },
  { key: "ravi", name: "Ravi Kumar", role: "Picker", languageCode: "hi", languageName: "Hindi", ord: 9 },
  { key: "anjali", name: "Anjali Nair", role: "Packer", languageCode: "ml", languageName: "Malayalam", ord: 10 },
  { key: "ahmed", name: "Ahmed Al-Sayed", role: "Dock lead", languageCode: "ar", languageName: "Arabic", ord: 11 },
];

const WORKERS = [...CORE, ...ROTATING];
const BRIEF_COUNT = 40;
const BASE = new Date("2026-11-13T06:00:00Z").getTime();
const STEP_MS = 18 * 60 * 60 * 1000;

type SynthPoint = {
  label: DemoPointLabel;
  text: string;
  critical: boolean;
  keyTerms: readonly string[];
  checkQuestion: string;
  expectedAnswer: string;
  commonMisreadings: readonly string[];
};

const SYNTH_POINTS: SynthPoint[] = [
  SEED_POINTS[0] as SynthPoint,
  SYNTH_P2,
  SEED_POINTS[2] as SynthPoint,
  SEED_POINTS[3] as SynthPoint,
];

function briefTime(index: number): Date {
  return new Date(BASE + index * STEP_MS);
}

function briefId(index: number): string {
  return deterministicUuid("sample-brief", index);
}

function pointId(index: number, label: DemoPointLabel): string {
  return deterministicUuid("sample-point", index, label);
}

function deliveryId(index: number, workerKey: string): string {
  return deterministicUuid("sample-delivery", index, workerKey);
}

function rotatingFor(index: number): SyncWorker {
  const worker = ROTATING[index % ROTATING.length];
  if (!worker) throw new Error(`Missing rotating worker for ${index}`);
  return worker;
}

type Failure = { verdict: "misunderstood" | "unclear"; summary: string } | null;

function failureFor(index: number, workerKey: string, label: DemoPointLabel): Failure {
  if (label === "P1" && workerKey === "ramon" && index < 7) {
    return {
      verdict: "misunderstood",
      summary: "Thinks aisle 4 is the nearest aisle, not closed.",
    };
  }
  if (label === "P3" && workerKey === "arjun" && index >= 7 && index < 12) {
    return {
      verdict: "misunderstood",
      summary: "Treats the glove rule as only for spills, not for handling the drum.",
    };
  }
  if (label === "P4" && workerKey === "minh" && index >= 12 && index < 15) {
    return {
      verdict: "misunderstood",
      summary: "Cleans the leak first and reports afterwards.",
    };
  }
  if (label === "P2" && workerKey === rotatingFor(index).key && index % 3 === 0) {
    return {
      verdict: "unclear",
      summary: "Answer did not show whether the forks stay low.",
    };
  }
  return null;
}

function translationRow(
  briefIndex: number,
  label: DemoPointLabel,
  languageCode: DemoLanguageCode,
  attempt: number,
  data: {
    textNative: string;
    questionNative: string;
    textBack: string;
    questionBack: string;
    driftVerdict: DriftVerdictName;
    driftNote: string;
    isCurrent: boolean;
  },
  atMs: number,
): string[] {
  return [
    sqlString(deterministicUuid("sample-translation", briefIndex, label, languageCode, attempt)) + "::uuid",
    sqlString(pointId(briefIndex, label)) + "::uuid",
    sqlString(languageCode),
    sqlNumber(attempt),
    sqlString(data.textNative),
    sqlString(data.questionNative),
    sqlString(data.textBack),
    sqlString(data.questionBack),
    sqlString(data.driftVerdict),
    sqlNullableString(data.driftNote || null),
    sqlBool(data.isCurrent),
    sqlTimestamp(new Date(atMs)),
  ];
}

export function generateSampleHistorySql(): string {
  const crewRow = [
    sqlString(TEMPLATE_CREW_ID) + "::uuid",
    sqlString("Sample site history (synthetic)"),
    sqlString("warehouse"),
    sqlString("Sam Patel"),
    sqlString("template-disabled"),
    sqlBool(true),
    sqlTimestamp(briefTime(0)),
  ].join(", ");

  const workerRows = WORKERS.map((worker) =>
    [
      sqlString(deterministicUuid("sample-worker", worker.key)) + "::uuid",
      sqlString(TEMPLATE_CREW_ID) + "::uuid",
      sqlString(worker.name),
      sqlString(worker.role),
      sqlString(worker.languageCode),
      sqlString(worker.languageName),
      sqlBool(true),
      sqlBool(false),
      sqlString(worker.key),
      sqlNumber(worker.ord),
      sqlTimestamp(briefTime(0)),
    ].join(", "),
  );

  const briefRows: string[] = [];
  const pointRows: string[] = [];
  const deliveryRows: string[] = [];
  const resultRows: string[] = [];
  const translationRows: string[][] = [];

  for (let index = 0; index < BRIEF_COUNT; index += 1) {
    const at = briefTime(index);
    const atMs = at.getTime();

    briefRows.push(
      [
        sqlString(briefId(index)) + "::uuid",
        sqlString(TEMPLATE_CREW_ID) + "::uuid",
        sqlString(SAMPLE_BRIEF_TEXT),
        sqlString("sent") + "::brief_status",
        sqlBool(false),
        sqlString("synthetic"),
        sqlJson([]),
        "NULL",
        sqlTimestamp(at),
        sqlTimestamp(new Date(atMs + 5 * 60 * 1000)),
      ].join(", "),
    );

    SYNTH_POINTS.forEach((point, pointIndex) => {
      pointRows.push(
        [
          sqlString(pointId(index, point.label)) + "::uuid",
          sqlString(briefId(index)) + "::uuid",
          sqlNumber(pointIndex + 1),
          sqlString(point.label),
          sqlString(point.text),
          sqlBool(point.critical),
          sqlTextArray(point.keyTerms),
          sqlString(point.checkQuestion),
          sqlString(point.expectedAnswer),
          sqlJson(point.commonMisreadings),
        ].join(", "),
      );
    });

    const delivered = [...CORE, rotatingFor(index)];

    for (const worker of delivered) {
      const workerId = deterministicUuid("sample-worker", worker.key);
      const workerFailed = SYNTH_POINTS.some(
        (point) => failureFor(index, worker.key, point.label) !== null,
      );
      deliveryRows.push(
        [
          sqlString(deliveryId(index, worker.key)) + "::uuid",
          sqlString(briefId(index)) + "::uuid",
          sqlString(workerId) + "::uuid",
          sqlString(deterministicToken("sample", index, worker.key)),
          sqlString(workerFailed ? "needs_followup" : "cleared") + "::delivery_status",
          sqlTimestamp(new Date(atMs + 2 * 60 * 1000)),
          sqlTimestamp(new Date(atMs + 8 * 60 * 1000)),
        ].join(", "),
      );

      for (const point of SYNTH_POINTS) {
        const failure = failureFor(index, worker.key, point.label);
        resultRows.push(
          [
            sqlString(deliveryId(index, worker.key)) + "::uuid",
            sqlString(pointId(index, point.label)) + "::uuid",
            sqlNumber(1),
            sqlString(failure?.verdict ?? "understood"),
            sqlNullableString(failure?.summary ?? null),
            sqlTimestamp(new Date(atMs + 6 * 60 * 1000)),
          ].join(", "),
        );
      }
    }

    for (const languageCode of ["es", "tl", "ne", "vi"] as const) {
      for (const point of SYNTH_POINTS) {
        const translatedAt = atMs + 45 * 1000;
        if (point.label === "P2") {
          const base = P2_TRANSLATIONS[languageCode];
          if (languageCode === "tl" && index < 6) {
            translationRows.push(
              translationRow(
                index,
                point.label,
                languageCode,
                1,
                {
                  textNative: P2_DRIFT_TL.textNative,
                  questionNative: base.questionNative,
                  textBack: P2_DRIFT_TL.textBack,
                  questionBack: base.questionBack,
                  driftVerdict: "lost_detail",
                  driftNote: P2_DRIFT_TL.note,
                  isCurrent: false,
                },
                translatedAt,
              ),
            );
            translationRows.push(
              translationRow(
                index,
                point.label,
                languageCode,
                2,
                {
                  ...base,
                  driftVerdict: "match",
                  driftNote: "",
                  isCurrent: true,
                },
                translatedAt + 30 * 1000,
              ),
            );
          } else {
            translationRows.push(
              translationRow(
                index,
                point.label,
                languageCode,
                1,
                { ...base, driftVerdict: "match", driftNote: "", isCurrent: true },
                translatedAt,
              ),
            );
          }
          continue;
        }

        const fixture =
          point.label === "P3" && languageCode === "tl"
            ? demoTranslation("P3", "tl", 2)
            : demoTranslation(point.label, languageCode, 1);
        translationRows.push(
          translationRow(
            index,
            point.label,
            languageCode,
            1,
            {
              textNative: fixture.textNative,
              questionNative: fixture.questionNative,
              textBack: fixture.textBack,
              questionBack: fixture.questionBack,
              driftVerdict: "match",
              driftNote: "",
              isCurrent: true,
            },
            translatedAt,
          ),
        );
      }
    }
  }

  return `-- Readback · 0003_sample_history
-- GENERATED FILE — do not edit by hand.
-- Run \`npm run db:fixtures\` after changing shared/demo.ts.
--
-- A read-only, 30-day synthetic crew used by Insights (never by the live
-- console board): 12 workers, 7 languages, 40 briefings, 800 first-round
-- point results. It contains the discoverable failure patterns described in
-- the product spec. Every surface that reads it labels it synthetic.

INSERT INTO crews (id, name, site_type, supervisor, owner_token, is_template, created_at) VALUES
  (${crewRow})
ON CONFLICT (id) DO NOTHING;

INSERT INTO workers (id, crew_id, name, role, language_code, language_name, is_simulated, is_judge_slot, sim_profile, ord, created_at) VALUES
${workerRows.map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO briefs (id, crew_id, original_text, status, is_seed, source, ambiguities, error, created_at, sent_at) VALUES
${briefRows.map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

INSERT INTO points (id, brief_id, ord, label, text, critical, key_terms, check_question, expected_answer, common_misreadings) VALUES
${pointRows.map((row) => `  (${row})`).join(",\n")}
ON CONFLICT (id) DO NOTHING;

${insertStatements(
  "translations",
  [
    "id",
    "point_id",
    "language_code",
    "attempt",
    "text_native",
    "question_native",
    "text_back",
    "question_back",
    "drift_verdict",
    "drift_note",
    "is_current",
    "created_at",
  ],
  translationRows,
  150,
)}

${insertJoinedStatements(
  "deliveries",
  ["id", "brief_id", "worker_id", "access_token", "status", "opened_at", "completed_at"],
  deliveryRows,
  150,
)}

${insertJoinedStatements(
  "point_results",
  ["delivery_id", "point_id", "round", "final_verdict", "summary", "decided_at"],
  resultRows,
  200,
)}

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0003')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
`;
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(entry).href === import.meta.url;
}

if (isMain()) {
  const sql = generateSampleHistorySql();
  writeFileSync(OUTPUT, sql, "utf8");
  const existing = readFileSync(OUTPUT, "utf8");
  console.log(`Wrote ${OUTPUT} (${existing.length.toLocaleString()} bytes)`);
}
