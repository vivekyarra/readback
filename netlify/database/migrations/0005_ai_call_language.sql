-- Readback · 0005_ai_call_language
--
-- Translation, verification and clarification calls are per language. Keeping
-- the language on the call lets "Under the hood" explain exactly which model
-- handled each language, and lets the verifier pick a back-translator from a
-- different provider than the translator that actually ran (including a
-- fallback model), rather than assuming the primary plan held.

ALTER TABLE ai_calls ADD COLUMN language_code text;

CREATE INDEX ai_calls_brief_stage_language_idx
  ON ai_calls (brief_id, stage, language_code, created_at DESC);

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0005')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
