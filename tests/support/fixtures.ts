import type { PromptPoint } from "../../netlify/lib/ai/prompts";
import type { LanguageInfo } from "../../shared/languages";

export const SPANISH: LanguageInfo = {
  code: "es",
  name: "Spanish",
  nativeName: "Español",
  dir: "ltr",
  speech: "es-ES",
  demo: true,
};

export const POINT: PromptPoint = {
  label: "P1",
  text: "Aisle 4 is closed for the whole shift.",
  critical: true,
  key_terms: ["Aisle 4", "closed", "whole shift"],
  check_question: "You need the back racks. Which route do you take?",
  expected_answer: "Do not enter aisle 4; take route B along the dock wall.",
  common_misreadings: ["Thinks aisle 4 is only closed nearby."],
};

export function splitReply(): string {
  return JSON.stringify({
    points: [
      {
        label: "P1",
        text: "Aisle 4 is closed for the whole shift.",
        critical: true,
        key_terms: ["Aisle 4", "closed", "whole shift"],
        check_question: "You need the back racks. Which route do you take?",
        expected_answer: "Do not enter aisle 4; take route B along the dock wall.",
        common_misreadings: ["Thinks aisle 4 is only closed nearby."],
      },
    ],
    ambiguities: [],
  });
}

export function translateReply(
  labels: readonly string[] = ["P1"],
  prefix = "El pasillo 4 está cerrado.",
): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_native: `${prefix} (${label})`,
      question_native: `Necesitas llegar a los estantes. ¿Qué ruta tomas? (${label})`,
    })),
  });
}

export function backReply(
  labels: readonly string[] = ["P1"],
  text = "Aisle 4 is closed for the whole shift.",
): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_back: `${text} (${label})`,
      question_back: "You need the back racks. Which route do you take?",
    })),
  });
}

export function compareReply(
  verdict: "match" | "minor_drift" | "lost_detail" | "meaning_changed",
  labels: readonly string[] = ["P1"],
  note = "",
): string {
  return JSON.stringify({
    items: labels.map((label) => ({ label, verdict, note })),
  });
}

export function gradeReply(
  labels: readonly string[],
  verdict: "understood" | "misunderstood" | "unclear",
  misunderstanding = "",
): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      verdict,
      evidence_quote: "no entro por el pasillo 4",
      answer_english: "I do not enter aisle 4.",
      misunderstanding,
      confidence: 0.9,
    })),
  });
}
