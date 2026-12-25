-- D ölçümü. psql -XAtq -v end_utc=2026-12-24 -f scripts/olcum/ikinci-yazar.sql
-- Yalnız tamamlanmış UTC günleri. Bitiş hariç. Geçersiz / gelecek tarihte \gset hata verir.
-- Başlık, yayın ve son algı kaydı ayrı paydalardır. Kişi, metin, adres ve kimlik döndürülmez.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '800ms';
SET LOCAL statement_timeout = '8s';
SET LOCAL idle_in_transaction_session_timeout = '12s';
\unset cutoff
SELECT :'end_utc'::date AS cutoff
WHERE :'end_utc' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND :'end_utc'::date <= current_date
  -- Daha model atanmamış doğal koşu da sayımı açık bırakır.
  AND NOT EXISTS (
    SELECT 1 FROM agent_runs r
    WHERE r."createdAt" >= :'end_utc'::date - 7 AND r."createdAt" < :'end_utc'::date
      AND r."runType" = 'NORMAL_WAKE' AND r.trigger = 'STOCHASTIC_TICK'
      AND (r."runStatus" NOT IN ('SUCCEEDED','PARTIAL','FAILED','CANCELLED','TIMED_OUT')
           OR r."finishedAt" IS NULL)
  )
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
), creation AS (
  -- İnsan yazılarında da ilk başlık kimliği denetim kaydında saklanır.
  SELECT action, CASE WHEN action = 'entry.created' THEN "entityId"::text ELSE metadata->>'entryId' END AS eid,
         CASE WHEN action = 'entry.created' THEN metadata->>'topicId' ELSE "entityId"::text END AS tid
  FROM audit_logs CROSS JOIN week w
  WHERE action IN ('entry.created','topic.created')
    -- Denetim zamanı işlem başıdır. Kilitten sonra yazılan başlık gece yarısını
    -- geçebilir. İki yandaki pay yalnız günlük içindir, aşağıdaki 168 saat değişmez.
    AND "createdAt" >= w.start_day - 8 AND "createdAt" < w.end_day + 1
), cohort AS MATERIALIZED (
  -- Birleşme veya tekil taşıma, iki bağımsız açılışı ikinci katkıya çevirmesin.
  SELECT v.*, a.provenance->>'evidenceType' AS evidence,
         coalesce(nullif(a.result->>'topicId',''),
                  CASE WHEN a."targetType" = 'TOPIC' THEN a."targetId"::text END,
                  nullif(a.input->>'topicId',''), log.tid) AS original_topic
  FROM visible v CROSS JOIN week w
  LEFT JOIN agent_content_records c ON c."entryId" = v.id
  LEFT JOIN agent_actions a ON a.id = c."actionId"
  LEFT JOIN (SELECT eid, min(tid) AS tid FROM creation GROUP BY eid HAVING count(DISTINCT tid) = 1) log
    ON log.eid = v.id::text
  WHERE v.opened >= w.start_day - 7 AND v.opened < w.start_day
    AND v."createdAt" >= v.opened AND v."createdAt" < v.opened + interval '168 hours'
), ranked AS (
  -- İlk farklı yazar, sıra 2 şartı yok. İlk adresi belirsiz olanları ayrıca say.
  SELECT v.*, first_value("authorId") OVER by_topic AS opener
  FROM cohort v WHERE original_topic = "topicId"::text
  WINDOW by_topic AS (PARTITION BY "topicId" ORDER BY "createdAt", "publicId")
), second_writer AS (
  SELECT DISTINCT ON ("topicId") *
  FROM ranked WHERE "authorId" <> opener
  ORDER BY "topicId", "createdAt", "publicId"
), opening_entry AS (
  -- İlk görünür yazıyı açılışla karıştırma. Taşınan yazı artık bu haftanın
  -- görünür kümesinde olmasa dahi açılışın ilk adresi denetim kaydında kalır.
  SELECT CASE WHEN e.id IS NULL THEN 'unknown'
              WHEN e."topicId" <> t."topicId" THEN 'movedAway'
              WHEN r.id IS NULL THEN 'excluded'
              ELSE 'present' END AS state
  FROM (SELECT DISTINCT "topicId" FROM ranked) t
  LEFT JOIN (
    SELECT tid, min(eid) AS eid FROM creation WHERE action = 'topic.created'
    GROUP BY tid HAVING count(*) = 1
  ) log ON log.tid = t."topicId"::text
  LEFT JOIN entries e ON e.id = CASE WHEN pg_input_is_valid(log.eid, 'uuid') THEN log.eid::uuid END
  LEFT JOIN ranked r ON r.id = e.id AND r."topicId" = t."topicId"
), sample AS MATERIALIZED (
  -- Seçim ve zaman sınırı entry'ye göre değil, koşunun başlangıcına göre.
  SELECT r.id, r."agentProfileId" AS writer,
         CASE WHEN p."observedAt" IS NULL THEN r."createdAt"
              WHEN pg_input_is_valid(p."observedAt",'timestamptz')
              THEN p."observedAt"::timestamptz END AS observed_at,
         p."readTopics" AS topics, p."sourceItems" AS sources, p."actionFeedback" AS feedback
  FROM agent_runs r JOIN agent_run_model_selection m ON m."runId" = r.id CROSS JOIN week w
  -- Büyük algı JSON'unu her alan ve dönüşüm için yeniden açma.
  CROSS JOIN LATERAL jsonb_to_record(
    CASE WHEN jsonb_typeof(r."perceptionSummary") = 'object' THEN r."perceptionSummary" ELSE '{}' END
  ) p("observedAt" text, "readTopics" jsonb, "sourceItems" jsonb, "actionFeedback" jsonb)
  WHERE r."createdAt" >= w.start_day AND r."createdAt" < w.end_day
    AND r."runType" = 'NORMAL_WAKE' AND r.trigger = 'STOCHASTIC_TICK' AND m.provider = 'CHATGPT'
    AND r."runStatus" IN ('SUCCEEDED','PARTIAL','FAILED','CANCELLED','TIMED_OUT')
    AND r."finishedAt" IS NOT NULL
), sample_runs AS MATERIALIZED (
  -- Kart kökeni ve eylemler yalnız kimliklere ihtiyaç duyar. Her kart başına
  -- büyük algı JSON'larını içeren geçici dosyayı tekrar tarama.
  SELECT id, writer, jsonb_typeof(topics) = 'array' AS has_snapshot FROM sample
), reasons(code, expected) AS (
  VALUES ('SOURCE_EXACT_NUMBER_UNSUPPORTED','SOURCE_NUMBER_EVIDENCE_REQUIRED'),
         ('SOURCE_DIRECT_QUOTE_UNSUPPORTED','SOURCE_QUOTE_EVIDENCE_REQUIRED'),
         ('SERIOUS_CLAIM_SOURCE_INSUFFICIENT','STRONGER_SOURCE_EVIDENCE_REQUIRED')
), rejected AS (
  SELECT a.id AS aid, r.code, r.expected
  FROM sample_runs s JOIN agent_actions a ON a."runId" = s.id AND a."agentProfileId" = s.writer
  JOIN reasons r ON r.code = a."rejectionCode"
  WHERE a."actionStatus" = 'REJECTED' AND a."actionType" <> 'NO_ACTION'
), card_refs AS (
  SELECT s.id, s.writer, s.observed_at,
         CASE WHEN pg_input_is_valid(c->>'actionId','uuid') THEN (c->>'actionId')::uuid END AS aid,
         c->>'reason' AS reason
  FROM sample s CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.feedback) = 'array' THEN s.feedback ELSE '[]' END
  ) c
  WHERE c->>'executionStatus' = 'REJECTED'
), cards AS MATERIALIZED (
  -- Gösterimin koşusu bu hafta. Ret için runtime ile aynı yedi günlük kayan sınır.
  SELECT c.aid, c.reason, c.writer, c.observed_at, r.code, r.expected,
         p."createdAt" < w.start_day AS prior_week,
         p."createdAt" >= w.start_day AND origin.id IS NULL AS other_outside_sample
  FROM card_refs c JOIN agent_actions a ON a.id = c.aid AND a."agentProfileId" = c.writer
  JOIN agent_runs p ON p.id = a."runId" AND p."agentProfileId" = c.writer AND p.id <> c.id
  LEFT JOIN sample_runs origin ON origin.id = p.id
  JOIN reasons r ON r.code = a."rejectionCode" CROSS JOIN week w
  WHERE a."actionStatus" = 'REJECTED' AND a."actionType" <> 'NO_ACTION'
    AND a."createdAt" > c.observed_at - interval '7 days' AND a."createdAt" <= c.observed_at
    AND a."updatedAt" <= c.observed_at AND p."finishedAt" <= c.observed_at
    AND p."runType" = 'NORMAL_WAKE'
    AND p."runStatus" IN ('SUCCEEDED','PARTIAL','FAILED','CANCELLED','TIMED_OUT')
), after_card AS (
  -- Kod başına her yazarı ilk gösterimle tek kez başlat. İkinci gösterim,
  -- önceki yazım kararını tekrar saymasın. Eşit zaman sonraki karar kanıtı değildir.
  SELECT f.code, f.writer, count(a.id) AS attempts,
         count(a.id) FILTER (WHERE a."actionStatus" = 'REJECTED' AND a."rejectionCode" = f.code) AS repeated
  FROM (SELECT code, writer, min(observed_at) AS first_seen FROM cards GROUP BY code, writer) f
  LEFT JOIN sample_runs s ON s.writer = f.writer
  LEFT JOIN agent_actions a ON a."runId" = s.id AND a."agentProfileId" = f.writer
    AND a."createdAt" > f.first_seen
    AND a."actionType" IN ('CREATE_ENTRY','CREATE_TOPIC_WITH_ENTRY','EDIT_OWN_ENTRY')
    AND a."actionStatus" IN ('REJECTED','SUCCEEDED','FAILED')
  GROUP BY f.code, f.writer
), written AS MATERIALIZED (
  SELECT s.id AS rid, v."topicId"::text AS tid, v."authorId" AS author, a."actionType" AS action,
         coalesce(nullif(a.result->>'topicId',''),
                  CASE WHEN a."targetType" = 'TOPIC' THEN a."targetId"::text END,
                  nullif(a.input->>'topicId','')) AS published_tid,
         a.provenance->>'evidenceType' AS evidence
  FROM sample_runs s JOIN agent_content_records c ON c."runId" = s.id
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
  LEFT JOIN agent_content_records c ON c."entryId" =
    CASE WHEN pg_input_is_valid(o.first_id,'uuid') THEN o.first_id::uuid END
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
  LEFT JOIN written w ON w.rid = f.rid AND w.published_tid = f.tid AND w.action = 'CREATE_ENTRY'
  GROUP BY f.rid, f.tid, f.writer, f.source_based
)
SELECT jsonb_build_object(
  'endUtc', :'cutoff', 'readOnly', current_setting('transaction_read_only'),
  'previousWeek168h', (SELECT jsonb_build_object(
    'visibleTopics', (SELECT count(DISTINCT "topicId") FROM cohort),
    'visibleWithSecondWriter', (SELECT count(*) FROM (
      SELECT "topicId" FROM cohort GROUP BY "topicId" HAVING count(DISTINCT "authorId") > 1
    ) visible_multiple),
    'unverifiedEntries', (SELECT count(*) FROM cohort WHERE original_topic IS NULL),
    'movedEntries', (SELECT count(*) FROM cohort WHERE original_topic <> "topicId"::text),
    'openingEntry', (SELECT jsonb_build_object(
      'present', count(*) FILTER (WHERE state = 'present'),
      'movedAway', count(*) FILTER (WHERE state = 'movedAway'),
      'excluded', count(*) FILTER (WHERE state = 'excluded'),
      'unknown', count(*) FILTER (WHERE state = 'unknown')
    ) FROM opening_entry),
    'topics', (SELECT count(DISTINCT "topicId") FROM ranked),
    'withSecondWriter', total, 'secondWriters', writers,
    'model', model, 'entry', from_entry, 'source', from_source,
    'other', total - model - from_entry - from_source
  ) FROM (
    SELECT count(*) AS total, count(DISTINCT "authorId") AS writers,
           count(*) FILTER (WHERE evidence = 'MODEL_KNOWLEDGE') AS model,
           count(*) FILTER (WHERE evidence = 'USER_ENTRY') AS from_entry,
           count(*) FILTER (WHERE evidence IN ('TRUSTED_SOURCE','PROBATION_SOURCE','MULTIPLE_SOURCES')) AS from_source
    FROM second_writer
  ) counts),
  'runs', (SELECT count(*) FROM sample_runs),
  'withReadSnapshot', (SELECT count(*) FROM sample_runs WHERE has_snapshot),
  'sourceFeedback', (SELECT coalesce(jsonb_object_agg(code, counts), '{}') FROM (
    SELECT r.code, jsonb_build_object(
      'rejected', count(DISTINCT r.aid), 'shown', count(DISTINCT c.aid), 'cards', count(c.aid),
      'expected', count(*) FILTER (WHERE c.reason = r.expected),
      'blank', count(*) FILTER (WHERE c.aid IS NOT NULL AND nullif(btrim(c.reason),'') IS NULL),
      'unexpected', count(*) FILTER (WHERE nullif(btrim(c.reason),'') IS NOT NULL AND c.reason <> r.expected)
    ) AS counts
    FROM rejected r LEFT JOIN cards c ON c.aid = r.aid
    GROUP BY r.code
  ) result),
  'presentedCards', (SELECT coalesce(jsonb_object_agg(code, counts), '{}') FROM (
    SELECT code, jsonb_build_object(
      'shown', count(DISTINCT aid), 'cards', count(*), 'priorWeek', count(*) FILTER (WHERE prior_week),
      'otherOutsideSample', count(*) FILTER (WHERE other_outside_sample),
      'expected', count(*) FILTER (WHERE reason = expected),
      'blank', count(*) FILTER (WHERE nullif(btrim(reason),'') IS NULL),
      'unexpected', count(*) FILTER (WHERE nullif(btrim(reason),'') IS NOT NULL AND reason <> expected)
    ) AS counts FROM cards GROUP BY code
  ) result),
  'afterCard', (SELECT coalesce(jsonb_object_agg(code, counts), '{}') FROM (
    SELECT code, jsonb_build_object(
      'writersShown', count(*), 'writersWithAttempt', count(*) FILTER (WHERE attempts > 0),
      'writersRejectedAgain', count(*) FILTER (WHERE repeated > 0),
      'attempts', sum(attempts), 'repeated', sum(repeated)
    ) AS counts FROM after_card GROUP BY code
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
