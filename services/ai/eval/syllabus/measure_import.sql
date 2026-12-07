-- Syllabus extraction evaluation: the measures of phase-2-plan § 9 "Evaluation" for ONE
-- syllabus, computed from what the app stored when the student saved the reviewed draft.
-- Read-only. Procedure and limits: README.md next to this file.
--
-- Run from the repository root, database container running (README.md has the PowerShell form):
--   docker compose exec -T db psql -U postgres -d ai_tutor -x -v subject_id=<subject UUID> -f - < services/ai/eval/syllabus/measure_import.sql
--
-- Valid only for a subject that was EMPTY before the import (so the save was a REPLACE),
-- with exactly one saved extraction, and measured right after saving (later edits on the
-- subject page would change the counts). The "check" column says if that isn't so.

WITH RECURSIVE
job AS (
  SELECT id, result, created_at, started_at, finished_at, attempts
  FROM processing_jobs
  WHERE job_type = 'SYLLABUS_EXTRACTION'
    AND status = 'SUCCEEDED'
    AND finalized_at IS NOT NULL
    AND payload ->> 'subjectId' = :'subject_id'
),
-- Every topic of the draft, at any depth (units' topics, unit-less topics, children).
drafted (node) AS (
  SELECT t FROM job, jsonb_array_elements(job.result -> 'units') AS u,
    jsonb_array_elements(u -> 'topics') AS t
  UNION ALL
  SELECT t FROM job, jsonb_array_elements(job.result -> 'topicsWithoutUnit') AS t
  UNION ALL
  SELECT c FROM drafted, jsonb_array_elements(drafted.node -> 'children') AS c
),
saved AS (
  SELECT
    count(*) FILTER (WHERE source = 'EXTRACTED') AS kept_as_is,
    count(*) FILTER (WHERE source = 'EXTRACTED_EDITED') AS edited,
    count(*) FILTER (WHERE source = 'MANUAL') AS added_by_hand
  FROM topics
  WHERE subject_id = (:'subject_id')::uuid
),
kept_links AS (
  SELECT count(*) AS n
  FROM topic_prerequisites p
  JOIN topics t ON t.id = p.topic_id
  WHERE t.subject_id = (:'subject_id')::uuid AND p.source = 'AI_SUGGESTED'
),
m AS (
  SELECT
    (SELECT count(*) FROM job) AS saved_extractions,
    (SELECT count(*) FROM topics
      WHERE subject_id = (:'subject_id')::uuid
        AND created_at < (SELECT min(created_at) FROM job)) AS topics_before_import,
    (SELECT result -> 'extraction' ->> 'method' FROM job LIMIT 1) AS method,
    (SELECT result -> 'extraction' ->> 'model' FROM job LIMIT 1) AS model,
    (SELECT (result -> 'extraction' ->> 'pageCount')::int FROM job LIMIT 1) AS pages,
    (SELECT jsonb_array_length(result -> 'units') FROM job LIMIT 1) AS draft_units,
    (SELECT count(*) FROM drafted) AS draft_topics,
    (SELECT jsonb_array_length(result -> 'warnings') FROM job LIMIT 1) AS draft_warnings,
    (SELECT jsonb_array_length(result -> 'suggestedPrerequisites') FROM job LIMIT 1)
      AS suggested,
    (SELECT n FROM kept_links) AS suggestions_kept,
    (SELECT attempts FROM job LIMIT 1) AS attempts,
    (SELECT round(extract(epoch FROM finished_at - started_at)::numeric, 1) FROM job LIMIT 1)
      AS extraction_seconds,
    (SELECT round(extract(epoch FROM started_at - created_at)::numeric, 1) FROM job LIMIT 1)
      AS queue_seconds,
    saved.*
  FROM saved
)
SELECT
  CASE
    WHEN saved_extractions = 0 THEN 'NOT VALID: no saved extraction for this subject'
    WHEN saved_extractions > 1 THEN 'NOT VALID: more than one saved extraction (MERGE); use a fresh subject'
    WHEN topics_before_import > 0 THEN 'NOT VALID: the subject had topics before the import'
    ELSE 'ok'
  END AS "check",
  method, model, pages, draft_units, draft_topics, draft_warnings,
  kept_as_is,
  edited,
  draft_topics - kept_as_is - edited AS deleted_in_review,
  added_by_hand,
  round(100.0 * (edited + (draft_topics - kept_as_is - edited) + added_by_hand)
    / nullif(draft_topics, 0), 1) AS pct_topics_needing_correction,
  suggested,
  suggestions_kept,
  suggested - suggestions_kept AS suggestions_removed,
  extraction_seconds,
  queue_seconds,
  attempts
FROM m;
