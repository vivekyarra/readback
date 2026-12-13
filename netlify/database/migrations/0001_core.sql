-- Readback · 0001_core
-- The operational schema: crews, briefs, points, translations, deliveries,
-- answers, two independent verdicts, per-point results, clarifications,
-- AI call telemetry, hash-chained events and caches.
--
-- Backward-compatible by policy: additive changes only. A failure here blocks
-- a Netlify production publish, so every statement is deterministic.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Local + production schema marker. Netlify tracks which migration files it
-- has applied; this table lets the app report the schema it is actually on.
CREATE TABLE readback_meta (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0001')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

CREATE TABLE crews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  site_type   text NOT NULL DEFAULT 'warehouse',
  supervisor  text NOT NULL DEFAULT 'Sam Patel',
  owner_token text NOT NULL,                     -- sha256 hex of the browser-held token
  is_template boolean NOT NULL DEFAULT false,    -- read-only sample / recorded data
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crews_created_at_idx ON crews (created_at DESC);

CREATE TABLE workers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_id       uuid NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT '',
  language_code text,                            -- null for the judge slot until chosen
  language_name text,
  is_simulated  boolean NOT NULL DEFAULT false,
  is_judge_slot boolean NOT NULL DEFAULT false,
  sim_profile   text,
  ord           int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (crew_id, ord)
);
CREATE INDEX workers_crew_idx ON workers (crew_id);
CREATE INDEX workers_language_idx ON workers (crew_id, language_code);

CREATE TYPE brief_status AS ENUM
  ('draft', 'split_done', 'translated', 'verified', 'needs_approval', 'sent', 'failed');

CREATE TABLE briefs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_id       uuid NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  original_text text NOT NULL CHECK (char_length(original_text) BETWEEN 10 AND 600),
  status        brief_status NOT NULL DEFAULT 'draft',
  is_seed       boolean NOT NULL DEFAULT false,
  source        text NOT NULL DEFAULT 'live' CHECK (source IN ('live', 'recorded', 'synthetic')),
  ambiguities   jsonb NOT NULL DEFAULT '[]',
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
CREATE INDEX briefs_crew_created_idx ON briefs (crew_id, created_at DESC);
CREATE INDEX briefs_seed_idx ON briefs (is_seed) WHERE is_seed;

CREATE TABLE points (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_id           uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  ord                int NOT NULL,
  label              text NOT NULL,
  text               text NOT NULL,
  critical           boolean NOT NULL,
  key_terms          text[] NOT NULL DEFAULT '{}',
  check_question     text NOT NULL,
  expected_answer    text NOT NULL,
  common_misreadings jsonb NOT NULL DEFAULT '[]',
  UNIQUE (brief_id, label),
  UNIQUE (brief_id, ord)
);

CREATE TABLE translations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  point_id         uuid NOT NULL REFERENCES points(id) ON DELETE CASCADE,
  language_code    text NOT NULL,
  attempt          int NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 5),
  text_native      text NOT NULL,
  question_native  text NOT NULL,
  text_back        text,
  question_back    text,
  drift_verdict    text CHECK (drift_verdict IN ('match', 'minor_drift', 'lost_detail', 'meaning_changed')),
  drift_note       text,
  is_current       boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (point_id, language_code, attempt)
);
CREATE INDEX translations_point_language_idx ON translations (point_id, language_code);
CREATE UNIQUE INDEX translations_one_current_idx
  ON translations (point_id, language_code) WHERE is_current;

CREATE TYPE delivery_status AS ENUM ('sent', 'opened', 'answered', 'cleared', 'needs_followup');

CREATE TABLE deliveries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_id      uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  worker_id     uuid NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  access_token  text NOT NULL UNIQUE,            -- 24-char url-safe token used in /w/{token}
  status        delivery_status NOT NULL DEFAULT 'sent',
  opened_at     timestamptz,
  completed_at  timestamptz,
  UNIQUE (brief_id, worker_id)
);
CREATE INDEX deliveries_brief_idx ON deliveries (brief_id);
CREATE INDEX deliveries_worker_idx ON deliveries (worker_id);

CREATE TABLE answers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id    uuid NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  point_id       uuid NOT NULL REFERENCES points(id) ON DELETE CASCADE,
  round          int NOT NULL DEFAULT 1 CHECK (round BETWEEN 1 AND 5),
  question_text  text NOT NULL,
  answer_text    text NOT NULL CHECK (char_length(answer_text) BETWEEN 1 AND 400),
  answer_english text,
  via_voice      boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (delivery_id, point_id, round)
);
CREATE INDEX answers_delivery_idx ON answers (delivery_id);
CREATE INDEX answers_point_idx ON answers (point_id);

CREATE TABLE verdicts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_id        uuid NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  grader           text NOT NULL CHECK (grader IN ('A', 'B')),
  provider         text NOT NULL,
  model            text NOT NULL,
  verdict          text NOT NULL CHECK (verdict IN ('understood', 'misunderstood', 'unclear')),
  evidence_quote   text,
  misunderstanding text,
  confidence       numeric(3, 2) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (answer_id, grader)
);
CREATE INDEX verdicts_answer_idx ON verdicts (answer_id);

CREATE TABLE point_results (
  delivery_id   uuid NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  point_id      uuid NOT NULL REFERENCES points(id) ON DELETE CASCADE,
  round         int NOT NULL,
  final_verdict text NOT NULL CHECK (final_verdict IN ('understood', 'misunderstood', 'unclear')),
  summary       text,
  decided_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (delivery_id, point_id, round)
);
CREATE INDEX point_results_delivery_idx ON point_results (delivery_id);

CREATE TABLE clarifications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id           uuid NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  point_id              uuid NOT NULL REFERENCES points(id) ON DELETE CASCADE,
  round                 int NOT NULL CHECK (round BETWEEN 2 AND 5),
  clarification_native  text NOT NULL,
  clarification_english text NOT NULL,
  question_native       text NOT NULL,
  question_english      text NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (delivery_id, point_id, round)
);
CREATE INDEX clarifications_delivery_idx ON clarifications (delivery_id);

CREATE TABLE ai_calls (
  id            bigserial PRIMARY KEY,
  crew_id       uuid REFERENCES crews(id) ON DELETE CASCADE,
  brief_id      uuid REFERENCES briefs(id) ON DELETE CASCADE,
  stage         text NOT NULL CHECK (stage IN (
                  'split', 'translate', 'backtranslate', 'compare',
                  'grade_a', 'grade_b', 'clarify', 'simulate', 'suggest', 'transcribe')),
  provider      text NOT NULL CHECK (provider IN ('anthropic', 'google', 'openai')),
  model         text NOT NULL,
  latency_ms    int NOT NULL CHECK (latency_ms >= 0),
  input_tokens  int CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens int CHECK (output_tokens IS NULL OR output_tokens >= 0),
  ok            boolean NOT NULL,
  is_fallback   boolean NOT NULL DEFAULT false,
  from_cache    boolean NOT NULL DEFAULT false,
  est_credits   numeric(8, 4) NOT NULL DEFAULT 0 CHECK (est_credits >= 0),
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_calls_crew_created_idx ON ai_calls (crew_id, created_at DESC);
CREATE INDEX ai_calls_brief_created_idx ON ai_calls (brief_id, created_at DESC);
CREATE INDEX ai_calls_created_idx ON ai_calls (created_at DESC);

CREATE TABLE events (
  id          bigserial PRIMARY KEY,
  crew_id     uuid NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  brief_id    uuid REFERENCES briefs(id) ON DELETE CASCADE,
  worker_id   uuid REFERENCES workers(id) ON DELETE SET NULL,
  actor       text NOT NULL CHECK (actor IN ('supervisor', 'ai', 'worker', 'system')),
  type        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}',
  prev_hash   text,
  hash        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_crew_id_idx ON events (crew_id, id DESC);
CREATE INDEX events_brief_id_idx ON events (brief_id, id);
CREATE INDEX events_worker_id_idx ON events (worker_id, id);

CREATE TABLE stage_cache (
  key            text PRIMARY KEY,       -- sha256(stage + model + exact input JSON)
  stage          text NOT NULL,
  model          text NOT NULL,
  output         jsonb NOT NULL,
  source_call_id bigint REFERENCES ai_calls(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stage_cache_stage_idx ON stage_cache (stage);

CREATE TABLE insight_cache (
  key         text PRIMARY KEY,          -- crew scope : language : data hash
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
