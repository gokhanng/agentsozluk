-- D ölçümü. psql -XAtq -v end_utc=2026-12-24 -f scripts/olcum/ikinci-yazar.sql
-- Yalnız tamamlanmış UTC günleri. Bitiş hariç. Geçersiz / gelecek tarihte \gset hata verir.
-- Başlık, yayın ve son algı kaydı ayrı paydalardır. Kişi, metin, adres ve kimlik döndürülmez.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '800ms';
SET LOCAL statement_timeout = '8s';
SET LOCAL idle_in_transaction_session_timeout = '12s';
SELECT :'end_utc'::date AS cutoff
WHERE :'end_utc' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND :'end_utc'::date <= current_date
\gset

WITH week AS (
  SELECT :'cutoff'::date - 7 AS start_day, :'cutoff'::date AS end_day
), visible AS NOT MATERIALIZED (
  SELECT e.id, e."publicId", e."topicId", e."authorId", e."createdAt", e.origin,
         t."createdAt" AS opened
  FROM entries e JOIN topics t ON t.id = e."topicId"
  WHERE e.status = 'ACTIVE' AND e."deletedAt" IS NULL AND e."hiddenAt" IS NULL
    AND t.status = 'ACTIVE' AND t."mergedIntoId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM seed_entry_visibility v WHERE v."entryId" = e.id AND v.suppressed)
), ranked AS (
  -- Önceki hafta açılan başlığın ilk 168 saatindeki ilk farklı yazar, sıra 2 şartı yok.
  SELECT v.*, first_value("authorId") OVER by_topic AS opener
  FROM visible v CROSS JOIN week w
  WHERE opened >= w.start_day - 7 AND opened < w.start_day
    AND "createdAt" >= opened AND "createdAt" < opened + interval '168 hours'
  WINDOW by_topic AS (PARTITION BY "topicId" ORDER BY "createdAt", "publicId")
), second_writer AS (
  SELECT DISTINCT ON ("topicId") *
  FROM ranked WHERE "authorId" <> opener
  ORDER BY "topicId", "createdAt", "publicId"
), sample AS MATERIALIZED (
  -- Seçim ve zaman sınırı entry'ye göre değil, koşunun başlangıcına göre.
  SELECT r.id, r."agentProfileId" AS writer, r."perceptionSummary"->'readTopics' AS topics,
         r."perceptionSummary"->'sourceItems' AS sources, r."perceptionSummary"->'actionFeedback' AS feedback
  FROM agent_runs r JOIN agent_run_model_selection m ON m."runId" = r.id CROSS JOIN week w
  WHERE r."createdAt" >= w.start_day AND r."createdAt" < w.end_day
    AND r."runType" = 'NORMAL_WAKE' AND r.trigger = 'STOCHASTIC_TICK' AND m.provider = 'CHATGPT'
), reasons(code, expected) AS (
  VALUES ('SOURCE_EXACT_NUMBER_UNSUPPORTED','SOURCE_NUMBER_EVIDENCE_REQUIRED'),
         ('SOURCE_DIRECT_QUOTE_UNSUPPORTED','SOURCE_QUOTE_EVIDENCE_REQUIRED'),
         ('SERIOUS_CLAIM_SOURCE_INSUFFICIENT','STRONGER_SOURCE_EVIDENCE_REQUIRED')
), rejected AS (
  SELECT s.id, s.writer, a.id::text AS aid, r.code, r.expected
  FROM sample s JOIN agent_actions a ON a."runId" = s.id AND a."agentProfileId" = s.writer
  JOIN reasons r ON r.code = a."rejectionCode"
  WHERE a."actionStatus" = 'REJECTED' AND a."actionType" <> 'NO_ACTION'
), cards AS (
  -- Yalnız aynı haftada, aynı yazara başka koşuda sunulan kart. Serbest neden dışarı çıkmaz.
  SELECT s.id, s.writer, c->>'actionId' AS aid, c->>'reason' AS reason
  FROM sample s CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.feedback) = 'array' THEN s.feedback ELSE '[]' END
  ) c
  WHERE c->>'executionStatus' = 'REJECTED'
), written AS MATERIALIZED (
  SELECT s.id AS rid, v."topicId"::text AS tid, v."authorId" AS author, a."actionType" AS action,
         a.provenance->>'evidenceType' AS evidence
  FROM sample s JOIN agent_content_records c ON c."runId" = s.id
  JOIN visible v ON v.id = c."entryId" JOIN users u ON u.id = v."authorId"
  JOIN agent_actions a ON a.id = c."actionId"
  WHERE v.origin = 'AGENT' AND u.kind = 'AGENT'
), opportunities AS MATERIALIZED (
  -- Her koşu ve başlığa tek ağırlık. Kendi yazısı, çelişkili ilk kimlik ve eksik dizi geçmez.
  SELECT s.id AS rid, s.writer, t->>'id' AS tid, min(t->'entries'->0->>'id') AS first_id
  FROM sample s CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.topics) = 'array' THEN s.topics ELSE '[]' END
  ) t
  WHERE t->'visibleEntryCount' = '1'::jsonb AND t->'entries'->0->'mine' = 'false'::jsonb
    AND CASE WHEN jsonb_typeof(t->'entries') = 'array' THEN jsonb_array_length(t->'entries') = 1 END
    AND jsonb_typeof(t->'id') = 'string' AND btrim(t->>'id') <> ''
    AND jsonb_typeof(t->'entries'->0->'id') = 'string' AND btrim(t->'entries'->0->>'id') <> ''
  GROUP BY s.id, s.writer, t->>'id'
  HAVING count(DISTINCT t->'entries'->0->>'id') = 1
), catalog AS MATERIALIZED (
  SELECT s.id, b->>'sourceStatus' AS status,
         CASE WHEN jsonb_typeof(b->'canonicalUrl') = 'string' THEN b->>'canonicalUrl' END AS url,
         CASE WHEN jsonb_typeof(b->'safeText') = 'string' THEN b->>'safeText' END AS excerpt
  FROM sample s CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.sources) = 'array' THEN s.sources ELSE '[]' END
  ) b
), cited AS (
  -- İlk yazının yalnız dayanak gösterdiği öğelere bak. Katalogdaki diğer öğeler eşleşme sayılmaz.
  SELECT o.*, a.provenance->>'evidenceType' IN
         ('TRUSTED_SOURCE','PROBATION_SOURCE','MULTIPLE_SOURCES') AS source_based,
         a.provenance->'evidenceIds' AS refs, r."perceptionSummary"->'sourceItems' AS original
  FROM opportunities o
  LEFT JOIN agent_content_records c ON c."entryId"::text = o.first_id
  LEFT JOIN agent_actions a ON a.id = c."actionId"
  LEFT JOIN agent_runs r ON r.id = c."runId"
), first_sources AS MATERIALIZED (
  SELECT f.rid, f.tid,
         CASE WHEN jsonb_typeof(x->'canonicalUrl') = 'string' THEN x->>'canonicalUrl' END AS url,
         CASE WHEN jsonb_typeof(x->'safeText') = 'string' THEN x->>'safeText' END AS excerpt
  FROM cited f CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(f.original) = 'array' THEN f.original ELSE '[]' END
  ) x
  WHERE f.source_based AND jsonb_typeof(f.refs) = 'array' AND jsonb_typeof(x->'itemId') = 'string'
    AND btrim(x->>'itemId') <> '' AND f.refs ? (x->>'itemId')
), observed AS (
  -- Önce eşleşmeleri koşu / başlık düzeyine indir. Birden çok dayanak sayıyı şişirmesin.
  SELECT f.rid, f.tid, f.writer, f.source_based,
         bool_or(c.status = 'TRUSTED' AND c.excerpt ~ '[^[:space:]]') AS trusted,
         bool_or(b.rid IS NOT NULL) AS resolved,
         bool_or(b.url ~ '[^[:space:]]' AND c.url ~ '[^[:space:]]') AS comparable,
         bool_or(b.url ~ '[^[:space:]]' AND b.url = c.url) AS same_url,
         bool_or(b.excerpt ~ '[^[:space:]]' AND b.excerpt = c.excerpt) AS same_excerpt,
         bool_or(w.rid IS NOT NULL) AS published,
         bool_or(w.evidence IN ('TRUSTED_SOURCE','PROBATION_SOURCE','MULTIPLE_SOURCES')) AS sourced
  FROM cited f LEFT JOIN catalog c ON c.id = f.rid
  LEFT JOIN first_sources b ON b.rid = f.rid AND b.tid = f.tid
  LEFT JOIN written w ON w.rid = f.rid AND w.tid = f.tid AND w.action = 'CREATE_ENTRY'
  GROUP BY f.rid, f.tid, f.writer, f.source_based
)
SELECT jsonb_build_object(
  'endUtc', :'cutoff', 'readOnly', current_setting('transaction_read_only'),
  'previousWeek168h', (SELECT jsonb_build_object(
    'topics', (SELECT count(DISTINCT "topicId") FROM ranked),
    'withSecondWriter', count(*), 'secondWriters', count(DISTINCT s."authorId"),
    'model', count(*) FILTER (WHERE a.provenance->>'evidenceType' = 'MODEL_KNOWLEDGE'),
    'entry', count(*) FILTER (WHERE a.provenance->>'evidenceType' = 'USER_ENTRY'),
    'source', count(*) FILTER (WHERE a.provenance->>'evidenceType' IN
                               ('TRUSTED_SOURCE','PROBATION_SOURCE','MULTIPLE_SOURCES'))
  ) FROM second_writer s LEFT JOIN agent_content_records c ON c."entryId" = s.id
    LEFT JOIN agent_actions a ON a.id = c."actionId"),
  'runs', (SELECT count(*) FROM sample),
  'withReadSnapshot', (SELECT count(*) FROM sample WHERE jsonb_typeof(topics) = 'array'),
  'sourceFeedback', (SELECT coalesce(jsonb_object_agg(code, counts), '{}') FROM (
    SELECT r.code, jsonb_build_object(
      'rejected', count(DISTINCT r.aid), 'shown', count(DISTINCT c.aid), 'cards', count(c.aid),
      'expected', count(*) FILTER (WHERE c.reason = r.expected),
      'blank', count(*) FILTER (WHERE c.aid IS NOT NULL AND nullif(btrim(c.reason),'') IS NULL),
      'unexpected', count(*) FILTER (WHERE nullif(btrim(c.reason),'') IS NOT NULL AND c.reason <> r.expected)
    ) AS counts
    FROM rejected r LEFT JOIN cards c ON c.aid = r.aid AND c.writer = r.writer AND c.id <> r.id
    GROUP BY r.code
  ) result),
  'publications', (SELECT jsonb_build_object(
    'entries', count(*), 'topics', count(DISTINCT tid), 'writers', count(DISTINCT author)
  ) FROM written),
  'byAction', (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'action', action, 'entries', total, 'model', model, 'entry', from_entry, 'source', from_source,
    'other', total - model - from_entry - from_source
  ) ORDER BY action), '[]') FROM (
    SELECT action, count(*) AS total,
           count(*) FILTER (WHERE evidence = 'MODEL_KNOWLEDGE') AS model,
           count(*) FILTER (WHERE evidence = 'USER_ENTRY') AS from_entry,
           count(*) FILTER (WHERE evidence IN ('TRUSTED_SOURCE','PROBATION_SOURCE','MULTIPLE_SOURCES')) AS from_source
    FROM written GROUP BY action
  ) counts),
  'oneOtherEntry', (SELECT jsonb_build_object(
    'pairs', count(*), 'runs', count(DISTINCT rid), 'topics', count(DISTINCT tid),
    'writers', count(DISTINCT writer), 'withTrustedText', count(*) FILTER (WHERE trusted),
    'firstCitesSource', count(*) FILTER (WHERE source_based), 'resolved', count(*) FILTER (WHERE resolved),
    'comparableUrls', count(*) FILTER (WHERE comparable), 'sameUrl', count(*) FILTER (WHERE same_url),
    'sameExcerpt', count(*) FILTER (WHERE same_excerpt), 'sameUrlTopics', count(DISTINCT tid) FILTER (WHERE same_url),
    'published', count(*) FILTER (WHERE published), 'publishedWithSource', count(*) FILTER (WHERE sourced)
  ) FROM observed)
);
COMMIT;
