-- Readback · 0006_api_core
--
-- Two things the API needs and the original schema did not have:
--
-- 1. A stage claim. Split, translate and verify call models for several
--    seconds. Holding a database transaction open across those calls would
--    exhaust the pool (the AI store also checks out connections), so a small
--    expiring claim row serialises double-clicks instead. A crashed function
--    releases its claim by expiry, never permanently.
--
-- 2. An explicit supervisor approval for a language whose critical point still
--    drifts after the automatic retry. The ledger event is still the audit
--    record; this table is the current-state lookup the board reads.
--
-- Additive only.

CREATE TABLE stage_claims (
  brief_id    uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  stage       text NOT NULL,
  claim_id    uuid NOT NULL DEFAULT gen_random_uuid(),
  claimed_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  PRIMARY KEY (brief_id, stage)
);
CREATE INDEX stage_claims_expiry_idx ON stage_claims (expires_at);

CREATE TABLE translation_approvals (
  brief_id      uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
  language_code text NOT NULL,
  approved_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brief_id, language_code)
);

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0006')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
