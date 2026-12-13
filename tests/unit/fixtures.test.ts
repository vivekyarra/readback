import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEMO_WORKERS,
  SEED_ANSWERS,
  SEED_CLARIFICATIONS,
  SEED_POINTS,
  SEED_TRANSLATIONS,
  demoTranslation,
} from "../../shared/demo";
import { finalVerdict } from "../../shared/verdict";
import { generateRecordedRunSql } from "../../scripts/gen-recorded-run";
import { generateSampleHistorySql } from "../../scripts/gen-sample-history";

const samplePath = resolve("netlify/database/migrations/0003_sample_history.sql");
const recordedPath = resolve("netlify/database/migrations/0004_recorded_run.sql");

describe("generated migrations stay in sync with the fixtures", () => {
  it("matches 0003_sample_history.sql", () => {
    expect(generateSampleHistorySql()).toBe(readFileSync(samplePath, "utf8"));
  });

  it("matches 0004_recorded_run.sql", () => {
    expect(generateRecordedRunSql()).toBe(readFileSync(recordedPath, "utf8"));
  });

  it("leaves transaction control to the migration runner", () => {
    expect(generateSampleHistorySql()).not.toMatch(/^BEGIN;$/m);
    expect(generateRecordedRunSql()).not.toMatch(/^BEGIN;$/m);
  });
});

describe("demo world invariants", () => {
  it("has one round-one answer per worker and point", () => {
    for (const worker of DEMO_WORKERS) {
      for (const point of SEED_POINTS) {
        const answers = SEED_ANSWERS.filter(
          (answer) =>
            answer.workerKey === worker.key && answer.label === point.label && answer.round === 1,
        );
        expect(answers, `${worker.key}/${point.label}`).toHaveLength(1);
      }
    }
  });

  it("uses exactly the two documented clarifications", () => {
    expect(SEED_CLARIFICATIONS).toHaveLength(2);
    const ramon = SEED_CLARIFICATIONS.find((row) => row.workerKey === "ramon");
    const arjun = SEED_CLARIFICATIONS.find((row) => row.workerKey === "arjun");
    expect(ramon?.label).toBe("P1");
    expect(arjun?.label).toBe("P3");
    for (const clarification of SEED_CLARIFICATIONS) {
      const answer = SEED_ANSWERS.find(
        (row) =>
          row.workerKey === clarification.workerKey &&
          row.label === clarification.label &&
          row.round === clarification.round,
      );
      expect(answer?.questionText).toBe(clarification.questionNative);
    }
  });

  it("only produces verdict pairs the agreement rule defines", () => {
    for (const answer of SEED_ANSWERS) {
      const [a, b] = answer.verdicts;
      const decision = finalVerdict(a.verdict, b.verdict);
      if (a.verdict === "understood" && b.verdict === "understood") {
        expect(decision.verdict).toBe("understood");
      } else if (a.verdict === "misunderstood" || b.verdict === "misunderstood") {
        expect(decision.verdict).toBe("misunderstood");
        expect(a.misunderstanding ?? b.misunderstanding).toBeTruthy();
      } else {
        expect(decision.verdict).toBe("unclear");
        expect(a.misunderstanding ?? b.misunderstanding).toBeTruthy();
      }
      expect(a.provider).not.toBe(b.provider);
    }
  });

  it("keeps exactly one current translation per point and language", () => {
    const keys = new Set<string>();
    for (const point of SEED_POINTS) {
      for (const language of ["es", "tl", "ne", "vi"] as const) {
        const current = SEED_TRANSLATIONS.filter(
          (row) =>
            row.label === point.label &&
            row.languageCode === language &&
            row.isCurrent,
        );
        expect(current, `${point.label}/${language}`).toHaveLength(1);
        const key = `${point.label}/${language}`;
        expect(keys.has(key)).toBe(false);
        keys.add(key);
      }
    }
  });

  it("records the Tagalog nitrile drift and its fix", () => {
    const first = demoTranslation("P3", "tl", 1);
    const retry = demoTranslation("P3", "tl", 2);
    expect(first.driftVerdict).toBe("lost_detail");
    expect(first.isCurrent).toBe(false);
    expect(first.textNative).not.toContain("nitrile");
    expect(retry.driftVerdict).toBe("match");
    expect(retry.isCurrent).toBe(true);
    expect(retry.textNative).toContain("nitrile");
  });

  it("keeps the sample history's discoverable failure counts", () => {
    const sql = generateSampleHistorySql();
    expect((sql.match(/'synthetic'/g) ?? [])).toHaveLength(40);
    expect((sql.match(/'lost_detail'/g) ?? [])).toHaveLength(6);
    expect((sql.match(/'misunderstood'/g) ?? [])).toHaveLength(15);
    expect((sql.match(/'unclear'/g) ?? [])).toHaveLength(14);
  });
});
