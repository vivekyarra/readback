import { z } from "zod";

const label = z
  .string()
  .trim()
  .regex(/^P\d{1,2}$/, "label must look like P1");

export const splitPointSchema = z.object({
  label,
  text: z.string().trim().min(3).max(240),
  critical: z.boolean(),
  key_terms: z.array(z.string().trim().min(1).max(80)).min(1).max(8),
  check_question: z.string().trim().min(8).max(320),
  expected_answer: z.string().trim().min(5).max(420),
  common_misreadings: z.array(z.string().trim().min(3).max(260)).min(1).max(3),
});

export const ambiguitySchema = z.object({
  phrase: z.string().trim().min(1).max(120),
  question_to_supervisor: z.string().trim().min(5).max(240),
});

export const splitSchema = z.union([
  z.object({
    points: z.array(splitPointSchema).min(1).max(6),
    ambiguities: z.array(ambiguitySchema).max(5).default([]),
  }),
  z.object({ error: z.literal("not_an_instruction") }),
]);

export const translationItemSchema = z.object({
  label,
  text_native: z.string().trim().min(1).max(700),
  question_native: z.string().trim().min(2).max(500),
});

export const translateSchema = z.object({
  items: z.array(translationItemSchema).min(1).max(6),
});

export const backtranslateItemSchema = z.object({
  label,
  text_back: z.string().trim().min(1).max(700),
  question_back: z.string().trim().min(2).max(500),
});

export const backtranslateSchema = z.object({
  items: z.array(backtranslateItemSchema).min(1).max(6),
});

export const driftVerdictSchema = z.enum([
  "match",
  "minor_drift",
  "lost_detail",
  "meaning_changed",
]);

export const compareSchema = z.object({
  items: z
    .array(
      z.object({
        label,
        verdict: driftVerdictSchema,
        note: z.string().trim().max(260).default(""),
      }),
    )
    .min(1)
    .max(6),
});

export const graderVerdictSchema = z.enum(["understood", "misunderstood", "unclear"]);

export const gradeSchema = z.object({
  items: z
    .array(
      z.object({
        label,
        verdict: graderVerdictSchema,
        evidence_quote: z.string().trim().max(500).default(""),
        answer_english: z.string().trim().max(700).default(""),
        misunderstanding: z.string().trim().max(300).default(""),
        confidence: z.coerce.number().min(0).max(1),
      }),
    )
    .min(1)
    .max(6),
});

export const clarifySchema = z.object({
  clarification_native: z.string().trim().min(5).max(700),
  clarification_english: z.string().trim().min(5).max(700),
  question_native: z.string().trim().min(5).max(500),
  question_english: z.string().trim().min(5).max(500),
});

export const simulateSchema = z.object({
  answers: z
    .array(
      z.object({
        label,
        answer_native: z.string().trim().min(1).max(400),
      }),
    )
    .min(1)
    .max(6),
});

export const suggestSchema = z.object({
  suggestions: z
    .array(
      z.object({
        term: z.string().trim().min(1).max(80),
        why_it_fails: z.string().trim().min(3).max(300),
        better_phrasing_english: z.string().trim().min(3).max(300),
        better_phrasing_native: z.string().trim().min(2).max(400),
      }),
    )
    .max(3),
});

export const transcribeSchema = z.object({
  text: z.string().trim().min(1).max(600),
});

export type SplitOutput = z.infer<typeof splitSchema>;
export type SplitPoint = z.infer<typeof splitPointSchema>;
export type Ambiguity = z.infer<typeof ambiguitySchema>;
export type TranslationItem = z.infer<typeof translationItemSchema>;
export type BacktranslateItem = z.infer<typeof backtranslateItemSchema>;
export type DriftVerdict = z.infer<typeof driftVerdictSchema>;
export type CompareOutput = z.infer<typeof compareSchema>;
export type GradeOutput = z.infer<typeof gradeSchema>;
export type GradeItem = z.infer<typeof gradeSchema>["items"][number];
export type ClarifyOutput = z.infer<typeof clarifySchema>;
export type SimulateOutput = z.infer<typeof simulateSchema>;
export type SuggestOutput = z.infer<typeof suggestSchema>;
