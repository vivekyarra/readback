-- Readback · 0002_views
-- Read models. Views are the contract between the API and the UI; keeping the
-- aggregation in SQL keeps the functions small and the numbers identical
-- everywhere (board, ledger, insights, exported CSV).

CREATE OR REPLACE VIEW v_latest_point_result AS
SELECT DISTINCT ON (delivery_id, point_id) *
FROM point_results
ORDER BY delivery_id, point_id, round DESC;

CREATE OR REPLACE VIEW v_delivery_board AS
SELECT d.id AS delivery_id,
       d.brief_id,
       d.status,
       d.access_token,
       w.id AS worker_id,
       w.name,
       w.role,
       w.language_code,
       w.language_name,
       w.is_simulated,
       w.is_judge_slot,
       w.ord,
       count(r.*) FILTER (WHERE r.final_verdict = 'understood')    AS understood,
       count(r.*) FILTER (WHERE r.final_verdict = 'misunderstood') AS misunderstood,
       count(r.*) FILTER (WHERE r.final_verdict = 'unclear')       AS unclear,
       count(r.*)                                                   AS checked,
       max(r.round)                                                 AS latest_round
FROM deliveries d
JOIN workers w ON w.id = d.worker_id
LEFT JOIN v_latest_point_result r ON r.delivery_id = d.id
GROUP BY d.id, w.id;

-- Phrasing that fails: misread key terms by language (first-round results only).
CREATE OR REPLACE VIEW v_term_failures AS
SELECT b.crew_id,
       w.language_code,
       w.language_name,
       kt.term,
       count(*) FILTER (WHERE pr.final_verdict <> 'understood') AS failures,
       count(*)                                                  AS total,
       max(pr.decided_at)                                        AS last_seen
FROM point_results pr
JOIN deliveries d ON d.id = pr.delivery_id
JOIN workers w    ON w.id = d.worker_id
JOIN points p     ON p.id = pr.point_id
JOIN briefs b     ON b.id = p.brief_id
CROSS JOIN LATERAL unnest(p.key_terms) AS kt(term)
WHERE pr.round = 1
GROUP BY b.crew_id, w.language_code, w.language_name, kt.term;

CREATE OR REPLACE VIEW v_drift_by_language AS
SELECT b.crew_id,
       t.language_code,
       count(*) FILTER (
         WHERE t.attempt = 1 AND t.drift_verdict IN ('lost_detail', 'meaning_changed')
       ) AS drifted,
       count(*) FILTER (WHERE t.attempt = 1) AS total
FROM translations t
JOIN points p ON p.id = t.point_id
JOIN briefs b ON b.id = p.brief_id
GROUP BY b.crew_id, t.language_code;

CREATE OR REPLACE VIEW v_language_comprehension AS
SELECT b.crew_id,
       w.language_code,
       w.language_name,
       count(*)                                                    AS total,
       count(*) FILTER (WHERE pr.final_verdict = 'understood')     AS understood,
       count(*) FILTER (WHERE pr.final_verdict = 'unclear')        AS unclear,
       count(*) FILTER (WHERE pr.final_verdict = 'misunderstood')  AS misunderstood,
       round(
         count(*) FILTER (WHERE pr.final_verdict = 'understood')::numeric
         / nullif(count(*), 0),
         4
       ) AS rate
FROM point_results pr
JOIN deliveries d ON d.id = pr.delivery_id
JOIN workers w    ON w.id = d.worker_id
JOIN briefs b     ON b.id = d.brief_id
WHERE w.language_code IS NOT NULL
GROUP BY b.crew_id, w.language_code, w.language_name;

CREATE OR REPLACE VIEW v_worker_point_matrix AS
SELECT b.crew_id,
       d.brief_id,
       d.id AS delivery_id,
       w.id AS worker_id,
       w.name,
       w.language_code,
       w.language_name,
       w.is_simulated,
       w.ord AS worker_ord,
       p.id AS point_id,
       p.label,
       p.ord AS point_ord,
       r.final_verdict,
       r.round,
       r.decided_at
FROM deliveries d
JOIN workers w ON w.id = d.worker_id
JOIN briefs b  ON b.id = d.brief_id
JOIN points p  ON p.brief_id = d.brief_id
LEFT JOIN v_latest_point_result r
  ON r.delivery_id = d.id AND r.point_id = p.id;

CREATE OR REPLACE VIEW v_brief_progress AS
SELECT b.crew_id,
       b.id AS brief_id,
       count(d.id)                                                  AS deliveries,
       count(d.id) FILTER (WHERE d.status = 'cleared')              AS cleared,
       count(d.id) FILTER (WHERE d.status = 'needs_followup')       AS needs_followup,
       count(d.id) FILTER (WHERE d.status IN ('sent', 'opened'))    AS waiting,
       count(d.id) FILTER (WHERE d.status = 'answered')             AS answered
FROM briefs b
LEFT JOIN deliveries d ON d.brief_id = b.id
GROUP BY b.crew_id, b.id;

INSERT INTO readback_meta (key, value)
VALUES ('schema_version', '0002')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
