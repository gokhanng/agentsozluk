import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../scripts/test-database-safety";

// Gerçek enum, uuid, bigint ve tarih tiplerini göç uygulanmış şemadan al.
// Verileri kopyalama. pg_temp kopyalarına yalnız bu testin sentetik satırları girer.
const tables = `
SET search_path = pg_temp, pg_catalog;
SET TIME ZONE 'UTC';
CREATE TEMP TABLE topics AS SELECT id, "createdAt", status, "mergedIntoId" FROM public.topics WITH NO DATA;
ALTER TABLE topics ALTER status SET DEFAULT 'ACTIVE';
CREATE TEMP TABLE users AS SELECT id, kind FROM public.users WITH NO DATA;
CREATE TEMP TABLE entries AS SELECT id, "topicId", "authorId", "createdAt", "publicId", origin, status, "deletedAt", "hiddenAt"
  FROM public.entries WITH NO DATA;
ALTER TABLE entries ALTER origin SET DEFAULT 'AGENT', ALTER status SET DEFAULT 'ACTIVE';
CREATE TEMP TABLE seed_entry_visibility AS SELECT "entryId", suppressed FROM public.seed_entry_visibility WITH NO DATA;
CREATE TEMP TABLE agent_runs AS SELECT id, "agentProfileId", "createdAt", "perceptionSummary",
  "runType", trigger, "runStatus", "finishedAt" FROM public.agent_runs WITH NO DATA;
ALTER TABLE agent_runs ALTER "runType" SET DEFAULT 'NORMAL_WAKE', ALTER trigger SET DEFAULT 'STOCHASTIC_TICK',
  ALTER "runStatus" SET DEFAULT 'SUCCEEDED', ALTER "finishedAt" SET DEFAULT '2024-12-17 00:01Z';
CREATE TEMP TABLE agent_run_model_selection AS SELECT "runId", provider FROM public.agent_run_model_selection WITH NO DATA;
CREATE TEMP TABLE agent_content_records AS SELECT "runId", "entryId", "actionId" FROM public.agent_content_records WITH NO DATA;
CREATE UNIQUE INDEX ON agent_content_records ("entryId");
CREATE TEMP TABLE agent_actions AS SELECT id, "actionType", provenance, "runId", "agentProfileId",
  "actionStatus", "rejectionCode", "createdAt", "updatedAt", result, "targetType", "targetId", input
  FROM public.agent_actions WITH NO DATA;
ALTER TABLE agent_actions ALTER "createdAt" SET DEFAULT '2024-12-17 00:00:10Z',
  ALTER "updatedAt" SET DEFAULT '2024-12-17 00:00:20Z';
CREATE TEMP TABLE audit_logs AS SELECT action, "entityId", metadata, "createdAt" FROM public.audit_logs WITH NO DATA;
`;

// SQL ve algı JSON'undaki aynı @etiket aynı sentetik UUID'ye çevrilir.
function fixtureIds(sql: string) {
  const ids = new Map<string, number>();
  return sql.replace(/@[a-z0-9-]+/gu, (label) => {
    if (!ids.has(label)) ids.set(label, ids.size + 1);
    return "00000000-0000-4000-8000-" + String(ids.get(label)).padStart(12, "0");
  });
}

const query = readFileSync("scripts/olcum/ikinci-yazar.sql", "utf8");
function run(
  fixtures: string,
  end = "2024-12-24",
  schema: "temp" | "public" = "temp",
  statement = query,
) {
  const url = new URL(requireTestDatabaseUrl(process.env.TEST_DATABASE_URL, "ikinci-yazar"));
  const password = decodeURIComponent(url.password);
  url.password = "";
  for (const name of [...url.searchParams.keys()]) {
    if (!["host", "sslmode", "connect_timeout"].includes(name)) url.searchParams.delete(name);
  }
  const result = spawnSync(
    "psql",
    [
      "-XAtqw",
      "-v",
      "ON_ERROR_STOP=1",
      "-v",
      "cutoff=2024-12-24",
      "-v",
      `end_utc=${end}`,
      "-d",
      url.toString(),
    ],
    {
      input:
        (schema === "temp" ? tables : "SET search_path=public,pg_catalog;\n") +
        fixtureIds(fixtures) +
        "\n" +
        statement,
      env: { ...process.env, PGPASSWORD: password },
      encoding: "utf8",
      timeout: 12_000,
    },
  );
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr };
}

function measure(fixtures: string) {
  const result = run(fixtures);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).not.toMatch(/PRIVATE|https:|writer-one|writer-two/);
  return JSON.parse(result.stdout);
}

describe("D · ikinci yazarın katkısı için salt okunur gözlem", () => {
  it("ilk yazısı taşınan, gizlenen ve açılış kanıtı olmayan başlıkları ayrı sayar", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES
        ('@u','2024-12-10'),('@v','2024-12-10'),('@z','2024-12-10'),('@a','2024-12-10'),
        ('@destination','2024-11-01');
      INSERT INTO entries VALUES
        ('@first','@destination','@x','2024-12-10',1,'WEB'),
        ('@second','@u','@y','2024-12-11',2,'WEB'),
        ('@unknown','@v','@x','2024-12-10',3,'WEB'),
        ('@hidden','@z','@x','2024-12-10',4,'WEB'),
        ('@kept','@z','@y','2024-12-11',5,'WEB'),
        ('@active','@a','@y','2024-12-10',6,'WEB');
      UPDATE entries SET status='HIDDEN' WHERE id='@hidden';
      INSERT INTO audit_logs VALUES
        ('topic.created','@u','{"entryId":"@first"}','2024-12-10'),
        ('topic.created','@z','{"entryId":"@hidden"}','2024-12-10'),
        ('topic.created','@v','{"entryId":"invalid"}','2024-12-10'),
        ('topic.created','@a','{"entryId":"@active"}','2024-12-10');
      INSERT INTO audit_logs SELECT 'entry.created',id,jsonb_build_object('topicId',"topicId"),"createdAt"
        FROM entries WHERE "publicId" IN (2,3,5);
    `);
    expect(data.previousWeek168h).toMatchObject({
      topics: 4,
      withSecondWriter: 0,
      movedEntries: 0,
      openingEntry: { present: 1, movedAway: 1, excluded: 1, unknown: 1 },
    });
  });

  it("aynı hafta örneklem dışındaki normal koşunun gösterilen ret kartını ayırır", () => {
    const data = measure(`
      INSERT INTO agent_runs(id,"agentProfileId","createdAt","finishedAt","perceptionSummary") VALUES
        ('@ret','@w','2024-12-17 01:00Z','2024-12-17 01:01Z',null),
        ('@goster','@w','2024-12-17 02:00Z','2024-12-17 02:01Z','{
          "actionFeedback":[{"actionId":"@a","executionStatus":"REJECTED","reason":null}]}');
      UPDATE agent_runs SET trigger='ADMIN_BULK' WHERE id='@ret';
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_actions VALUES
        ('@a','CREATE_ENTRY',null,'@ret','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED',
        '2024-12-17 01:00:10Z','2024-12-17 01:00:15Z');
    `);
    expect(data.sourceFeedback).toEqual({});
    expect(data.presentedCards.SOURCE_DIRECT_QUOTE_UNSUPPORTED).toMatchObject({
      shown: 1,
      cards: 1,
      priorWeek: 0,
      otherOutsideSample: 1,
    });
  });

  it("tekrarı ilk karttan sonra aynı yazar ve kodla ölçer, tekrar gösterimi ve çekimserliği ayırır", () => {
    const data = measure(`
      INSERT INTO agent_runs(id,"agentProfileId","createdAt","finishedAt","perceptionSummary") VALUES
        ('@ret','@w','2024-12-17 01:00Z','2024-12-17 01:01Z',null),
        ('@az','@x','2024-12-17 01:00Z','2024-12-17 01:01Z',null),
        ('@once','@w','2024-12-17 02:00Z','2024-12-17 02:05Z','{
          "actionFeedback":[{"actionId":"@a","executionStatus":"REJECTED","reason":null}]}'),
        ('@twice','@w','2024-12-17 03:00Z','2024-12-17 03:05Z','{
          "actionFeedback":[{"actionId":"@a","executionStatus":"REJECTED","reason":null}]}'),
        ('@silent','@x','2024-12-17 03:00Z','2024-12-17 03:05Z','{
          "actionFeedback":[{"actionId":"@b","executionStatus":"REJECTED","reason":null}]}');
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_actions VALUES
        ('@a','CREATE_ENTRY',null,'@ret','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED',
          '2024-12-17 01:00:10Z','2024-12-17 01:00:15Z'),
        ('@b','CREATE_ENTRY',null,'@az','@x','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED',
          '2024-12-17 01:00:10Z','2024-12-17 01:00:15Z'),
        ('@tie','CREATE_ENTRY',null,'@once','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED',
          '2024-12-17 02:00:00Z','2024-12-17 02:00:01Z'),
        ('@again','CREATE_ENTRY',null,'@once','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED',
          '2024-12-17 02:01:00Z','2024-12-17 02:01:01Z'),
        ('@different','CREATE_TOPIC_WITH_ENTRY',null,'@twice','@w','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED',
          '2024-12-17 03:01:00Z','2024-12-17 03:01:01Z'),
        ('@success','EDIT_OWN_ENTRY',null,'@twice','@w','SUCCEEDED',null,
          '2024-12-17 03:02:00Z','2024-12-17 03:02:01Z'),
        ('@none','NO_ACTION',null,'@silent','@x','SUCCEEDED',null,
          '2024-12-17 03:02:00Z','2024-12-17 03:02:01Z');
    `);
    expect(data.presentedCards.SOURCE_DIRECT_QUOTE_UNSUPPORTED).toMatchObject({
      cards: 3,
      priorWeek: 0,
      otherOutsideSample: 0,
    });
    expect(data.afterCard).toEqual({
      SOURCE_DIRECT_QUOTE_UNSUPPORTED: {
        writersShown: 2,
        writersWithAttempt: 1,
        writersRejectedAgain: 1,
        attempts: 3,
        repeated: 1,
      },
    });
  });

  it("önceki gün başlayan işlemde ilk başlığı bulur, açılış penceresini genişletmez", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES
        ('@topic','2024-12-10 00:00:00.050Z'),('@old','2024-12-09 23:59:59.950Z');
      INSERT INTO entries VALUES
        ('@first','@topic','@x','2024-12-10 00:00:00.050Z',1,'WEB'),
        ('@next','@topic','@y','2024-12-10 00:00:00.150Z',2,'WEB'),
        ('@early','@old','@x','2024-12-09 23:59:59.950Z',3,'WEB');
      INSERT INTO audit_logs VALUES
        ('topic.created','@topic','{"entryId":"@first"}','2024-12-09 23:59:59.950Z'),
        ('entry.created','@next','{"topicId":"@topic"}','2024-12-09 23:59:59.990Z'),
        ('topic.created','@old','{"entryId":"@early"}','2024-12-09 23:59:59.900Z');
    `);
    expect(data.previousWeek168h).toMatchObject({
      visibleTopics: 1,
      topics: 1,
      unverifiedEntries: 0,
      withSecondWriter: 1,
      other: 1,
    });
  });

  it("ikinci sırayı değil ilk farklı yazarı bulur, tam 168. saati ve görünmeyenleri dışarıda tutar", () => {
    const data = measure(`
      INSERT INTO topics VALUES ('@one','2024-12-10','ACTIVE',null),('@two','2024-12-16','ACTIVE',null),
        ('@merged','2024-12-16','ACTIVE','@two'),('@late','2024-12-17','ACTIVE',null),('@none','2024-12-16','ACTIVE',null);
      INSERT INTO entries VALUES
        ('@e0','@one','@writer-two','2024-12-10',0,'AGENT','HIDDEN'); INSERT INTO entries VALUES
        ('@e1','@one','@writer-one','2024-12-10',1),('@e2','@one','@writer-one','2024-12-10',2),
        ('@e3','@one','@writer-two','2024-12-16 23:59:59.999',3),('@e4','@one','@writer-three','2024-12-16 23:59:59.999',4),
        ('@e5','@two','@writer-one','2024-12-16',5),('@e6','@two','@writer-two','2024-12-23',6),
        ('@e7','@two','@writer-two','2024-12-17',7),('@e8','@two','@writer-two','2024-12-18',8),
        ('@e9','@two','@writer-two','2024-12-19',9),('@e10','@merged','@writer-one','2024-12-16',10),
        ('@e11','@late','@writer-one','2024-12-17',11),('@e12','@none','@writer-one','2024-12-16',12);
      UPDATE entries SET "hiddenAt"=now() WHERE id IN ('@e8','@e12');
      UPDATE entries SET "deletedAt"=now() WHERE id='@e9';
      INSERT INTO seed_entry_visibility VALUES ('@e7',true),('@e3',false);
      INSERT INTO agent_content_records VALUES ('@old','@e3','@a3'),('@old','@e4','@a4');
      INSERT INTO agent_actions VALUES ('@a3','CREATE_ENTRY','{"evidenceType":"USER_ENTRY"}'),
        ('@a4','CREATE_ENTRY','{"evidenceType":"MODEL_KNOWLEDGE"}');
      UPDATE agent_actions SET result='{"topicId":"@one"}';
      INSERT INTO audit_logs SELECT 'entry.created',id,jsonb_build_object('topicId',"topicId"),"createdAt"
        FROM entries WHERE "publicId" IN (1,2,5);
    `);
    expect(data.readOnly).toBe("on");
    expect(data.previousWeek168h).toEqual({
      topics: 2,
      withSecondWriter: 1,
      secondWriters: 1,
      model: 0,
      source: 0,
      entry: 1,
      other: 0,
      visibleTopics: 2,
      visibleWithSecondWriter: 1,
      movedEntries: 0,
      unverifiedEntries: 0,
      openingEntry: { present: 0, movedAway: 0, excluded: 0, unknown: 2 },
    });
  });

  it("son algıda koşu × başlığı tek sayar, ilk atıfla eşleşir ve yayına göre örnek seçmez", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES ('@t','2024-12-12'),('@other','2024-12-18'),('@new','2024-12-17');
      INSERT INTO users VALUES ('@u','AGENT');
      INSERT INTO entries VALUES ('@first','@t','@v','2024-12-12',1),('@reply','@t','@u','2024-12-17',2),
        ('@start','@new','@u','2024-12-17',3),('@suppressed','@other','@u','2024-12-18',4);
      INSERT INTO seed_entry_visibility VALUES ('@suppressed',true);
      INSERT INTO agent_runs VALUES
        ('@prev','@writer-one','2024-12-12','{"sourceItems":[
          {"itemId":"x","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE"},
          {"itemId":"y","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE"},
          {"itemId":"unused","canonicalUrl":"https://PRIVATE/2","safeText":"OTHER"}
        ]}'),
        ('@r','@writer-two','2024-12-17','{"readTopics":[
          {"id":"@t","visibleEntryCount":1,"entries":[{"id":"@first","mine":false}]},
          {"id":"@t","visibleEntryCount":1,"entries":[{"id":"@first","mine":false}]},
          {"id":"@mine","visibleEntryCount":1,"entries":[{"id":"@reply","mine":true}]},
          {"id":"@wrong","visibleEntryCount":1,"entries":{"bad":true}},
          {"id":"@mixed","visibleEntryCount":1,"entries":[{"id":"@a","mine":false}]},
          {"id":"@mixed","visibleEntryCount":1,"entries":[{"id":"@b","mine":false}]},
          {"id":"@str","visibleEntryCount":1,"entries":[{"id":"@a","mine":"false"}]},
          {"id":"@many","visibleEntryCount":2,"entries":[{"id":"@first","mine":false}]}
        ],"sourceItems":[
          {"itemId":"z","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE","sourceStatus":"TRUSTED"},
          {"itemId":"w","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE","sourceStatus":"TRUSTED"}
        ]}'),
        ('@abstain','@writer-one','2024-12-23 23:59:59.999','{"readTopics":[
          {"id":"@t","visibleEntryCount":1,"entries":[{"id":"@first","mine":false}]},
          {"id":"@other","visibleEntryCount":1,"entries":[{"id":"@unresolved","mine":false}]}
        ],"sourceItems":[{"itemId":"unused","canonicalUrl":"https://PRIVATE/2","safeText":"OTHER"},
          {"sourceStatus":"TRUSTED","safeText":{}},{"sourceStatus":"TRUSTED","safeText":"   "}]}'),
        ('@bad','@writer-three','2024-12-19','{"sourceItems":null,"readTopics":{}}'),
        ('@provider','@writer-three','2024-12-19',null),('@ops','@writer-three','2024-12-19',null),
        ('@end','@writer-three','2024-12-24',null);
      UPDATE agent_runs SET "runType"='REFLECTION' WHERE id='@ops';
      INSERT INTO agent_run_model_selection SELECT id, CASE WHEN id='@provider' THEN 'GEMINI' ELSE 'CHATGPT' END::public."AgentModelProvider" FROM agent_runs;
      INSERT INTO agent_content_records VALUES
        ('@prev','@first','@a'),('@r','@reply','@b'),('@r','@start','@c'),('@r','@suppressed','@d');
      INSERT INTO agent_actions VALUES
        ('@a','CREATE_ENTRY','{"evidenceType":"MULTIPLE_SOURCES","evidenceIds":["x","y"]}'),
        ('@b','CREATE_ENTRY','{"evidenceType":"TRUSTED_SOURCE"}'),
        ('@c','CREATE_TOPIC_WITH_ENTRY','{"evidenceType":"MODEL_KNOWLEDGE"}'),
        ('@d','CREATE_ENTRY',null);
      UPDATE agent_actions SET result='{"topicId":"@t"}' WHERE id IN ('@a','@b');
    `);
    expect(data.runs).toBe(3);
    expect(data.withReadSnapshot).toBe(2);
    expect(data.publications).toEqual({ entries: 2, writers: 1, topics: 2 });
    expect(data.byAction).toEqual([
      { action: "CREATE_ENTRY", entries: 1, source: 1, model: 0, entry: 0, other: 0 },
      { action: "CREATE_TOPIC_WITH_ENTRY", entries: 1, source: 0, model: 1, entry: 0, other: 0 },
    ]);
    expect(data.oneOtherEntry).toEqual({
      pairs: 3,
      runs: 2,
      topics: 2,
      writers: 2,
      withTrustedText: 1,
      firstCitesSource: 2,
      resolved: 2,
      comparableUrls: 2,
      sameUrl: 1,
      sameExcerpt: 1,
      sameUrlTopics: 1,
      published: 1,
      publishedWithSource: 1,
    });
  });

  it("ret, farklı işlem ve gösterim sayılarını ayırır, yazarı ve doğru nedeni eşler", () => {
    const data = measure(`
      INSERT INTO agent_runs VALUES
        ('@r','@writer-one','2024-12-17','{"actionFeedback":[{"actionId":"@a","executionStatus":"REJECTED"}]}'),
        ('@s','@writer-one','2024-12-18','{"actionFeedback":[
          {"actionId":"@a","executionStatus":"REJECTED","reason":"SOURCE_NUMBER_EVIDENCE_REQUIRED"},
          {"actionId":"@b","executionStatus":"SUCCEEDED"}]}'),
        ('@t','@writer-one','2024-12-19','{"actionFeedback":[
          {"actionId":"@a","executionStatus":"REJECTED","reason":null},
          {"actionId":"@c","executionStatus":"REJECTED","reason":"PRIVATE"}]}'),
        ('@u','@writer-two','2024-12-19','{"actionFeedback":[{"actionId":"@a","executionStatus":"REJECTED"}]}');
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_actions VALUES
        ('@a','CREATE_ENTRY',null,'@r','@writer-one','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('@b','CREATE_ENTRY',null,'@r','@writer-one','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('@c','CREATE_ENTRY',null,'@r','@writer-one','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED'),
        ('@d','CREATE_ENTRY',null,'@r','@writer-two','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('@e','CREATE_ENTRY',null,'@r','@writer-one','REJECTED','PRIVATE');
    `);
    expect(data.sourceFeedback).toEqual({
      SOURCE_EXACT_NUMBER_UNSUPPORTED: {
        rejected: 2,
        shown: 1,
        cards: 2,
        expected: 1,
        blank: 1,
        unexpected: 0,
      },
      SOURCE_DIRECT_QUOTE_UNSUPPORTED: {
        rejected: 1,
        shown: 1,
        cards: 1,
        expected: 0,
        blank: 0,
        unexpected: 1,
      },
    });
  });

  it("Prisma göçlerinden gelen gerçek public şemasında salt okunur çalışır", () => {
    const result = run("", "2000-01-15", "public");
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ readOnly: "on", endUtc: "2000-01-15" });
  });

  it("ilk yazı eşleşmesinde UUID tekil indeksinin kullanılabildiğini gösterir", () => {
    const sql = query.replace("WITH week AS (", "EXPLAIN (FORMAT JSON) WITH week AS (");
    // Birkaç satırlık paylaşılan test tablosunda tarama daha ucuz olabilir. Göçteki
    // indeksleri bağlantıya özel kopyaya al ve yalnız o tabloyu istatistikle.
    const result = run(
      `
        CREATE TEMP TABLE agent_content_records (LIKE public.agent_content_records INCLUDING INDEXES);
        INSERT INTO pg_temp.agent_content_records (id,"entryId","agentProfileId","runId","actionId","createdAt")
          SELECT gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now()
          FROM generate_series(1,2048);
        ANALYZE pg_temp.agent_content_records;
        SET search_path = pg_temp,public,pg_catalog;
        SET enable_seqscan = off;
        SET enable_hashjoin = off;
        SET enable_mergejoin = off;
        SET jit = off;
      `,
      "2000-01-15",
      "public",
      sql,
    );
    expect(result.status, result.stderr).toBe(0);
    type Plan = { "Index Name"?: string; "Index Cond"?: string; Plans?: Plan[] };
    const usesFirstEntryIndex = (node: Plan): boolean =>
      (node["Index Name"]?.startsWith("agent_content_records_entryId_") === true &&
        !!node["Index Cond"]?.includes("first_id")) ||
      !!node.Plans?.some(usesFirstEntryIndex);
    const plan = JSON.parse(result.stdout) as [{ Plan: Plan }];
    expect(usesFirstEntryIndex(plan[0].Plan)).toBe(true);
  });

  it.each(["QUEUED", "RUNNING", "CANCEL_REQUESTED", "SUCCEEDED"])(
    "sağlayıcı seçilmese bile bitişi olmayan doğal koşuda pencere kapanmaz (%s)",
    (status) => {
      const result =
        run(`INSERT INTO agent_runs(id,"agentProfileId","createdAt","runStatus","finishedAt")
          VALUES ('@r','@w','2024-12-23 23:59:59Z','${status}',null);`);
      expect(result.status).toBe(3);
      expect(result.stdout).toBe("");
    },
  );

  it("bitmemiş diğer koşuları ayırır, bitiş dahil olmaz", () => {
    const result =
      measure(`INSERT INTO agent_runs(id,"agentProfileId","createdAt","runStatus","runType","finishedAt")
          VALUES ('@r','@w','2024-12-23','RUNNING','REFLECTION',null),
          ('@s','@w','2024-12-24','QUEUED','NORMAL_WAKE',null);`);
    expect(result.runs).toBe(0);
  });

  it("önceki haftadan gelen kartları sunuldukları hafta sayar, gelecek ve süresi dolan retleri katmaz", () => {
    const data = measure(`
      INSERT INTO agent_runs(id,"agentProfileId","createdAt","finishedAt","perceptionSummary") VALUES
        ('@ret','@w','2024-12-16 23:00Z','2024-12-16 23:01Z',null),
        ('@eski','@w','2024-12-10 01:59Z','2024-12-10 02:01Z',null),
        ('@sonra','@w','2024-12-17 03:00Z','2024-12-17 03:01Z',null),
        ('@goster','@w','2024-12-17 01:59Z','2024-12-17 02:01Z','{
          "observedAt":"2024-12-17T02:00:00.000Z",
          "actionFeedback":[
            {"actionId":"@bir","executionStatus":"REJECTED","reason":null},
            {"actionId":"@iki","executionStatus":"REJECTED","reason":"SOURCE_QUOTE_EVIDENCE_REQUIRED"},
            {"actionId":"@uc","executionStatus":"REJECTED","reason":null},
            {"actionId":"@dort","executionStatus":"REJECTED","reason":null},
            {"actionId":"bozuk","executionStatus":"REJECTED","reason":"PRIVATE"}]}');
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_actions VALUES
        ('@bir','CREATE_ENTRY',null,'@ret','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED','2024-12-16 23:00:10Z','2024-12-16 23:00:20Z'),
        ('@iki','CREATE_ENTRY',null,'@ret','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED','2024-12-16 23:00:15Z','2024-12-16 23:00:30Z'),
        ('@uc','CREATE_ENTRY',null,'@eski','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED','2024-12-10 02:00Z','2024-12-10 02:00Z'),
        ('@dort','CREATE_ENTRY',null,'@sonra','@w','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED','2024-12-17 03:00Z','2024-12-17 03:00Z');
    `);
    expect(data.sourceFeedback.SOURCE_DIRECT_QUOTE_UNSUPPORTED).toMatchObject({
      rejected: 1,
      cards: 0,
    });
    expect(data.presentedCards).toEqual({
      SOURCE_DIRECT_QUOTE_UNSUPPORTED: {
        shown: 2,
        cards: 2,
        priorWeek: 2,
        otherOutsideSample: 0,
        blank: 1,
        expected: 1,
        unexpected: 0,
      },
    });
  });

  it("taşınan açılış, doğrulanamayan köken ve gerçek ikinci yazarı ayırır", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES ('@t','2024-12-10'),('@v','2024-12-10'),('@z','2024-12-10');
      INSERT INTO entries VALUES ('@a','@t','@x','2024-12-10',1),('@b','@t','@y','2024-12-11',2),
        ('@c','@v','@x','2024-12-10',3),('@d','@v','@y','2024-12-11',4),
        ('@e','@z','@x','2024-12-10',5),('@f','@z','@y','2024-12-11',6),
        ('@g','@t','@z','2024-12-11',7);
      UPDATE entries SET origin='WEB' WHERE id='@d';
      INSERT INTO audit_logs SELECT 'entry.created',id,jsonb_build_object('topicId',"topicId"),"createdAt"
        FROM entries WHERE "publicId" IN (1,3,4,5);
      INSERT INTO agent_content_records VALUES ('@run','@b','@ab'),('@run','@f','@af');
      INSERT INTO agent_actions (id,"actionType",provenance,result) VALUES
        ('@ab','CREATE_TOPIC_WITH_ENTRY','{"evidenceType":"TRUSTED_SOURCE"}','{"topicId":"@old","topicResolution":"CREATED"}'),
        ('@af','CREATE_ENTRY','{"evidenceType":"PLATFORM_EVENT"}','{"topicId":"@z"}');
    `);
    expect(data.previousWeek168h).toMatchObject({
      visibleTopics: 3,
      visibleWithSecondWriter: 3,
      topics: 3,
      withSecondWriter: 2,
      unverifiedEntries: 1,
      movedEntries: 1,
      secondWriters: 1,
      model: 0,
      source: 0,
      entry: 0,
      other: 2,
    });
  });

  it("yayını birleşme sonrası adrese değil gerçek yayın hedefine bağlar, iki kez saymaz", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES ('@new','2024-12-10');
      INSERT INTO users VALUES ('@user','AGENT');
      INSERT INTO entries VALUES ('@a','@new','@user','2024-12-19',1),('@b','@new','@user','2024-12-20',2);
      INSERT INTO agent_runs VALUES
        ('@run','@w','2024-12-19','{"readTopics":[
          {"id":"@old","visibleEntryCount":1,"entries":[{"id":"@x","mine":false}]}]}'),
        ('@run2','@w','2024-12-20','{"readTopics":[
          {"id":"@new","visibleEntryCount":1,"entries":[{"id":"INVALID","mine":false}]}]}');
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_content_records VALUES ('@run','@a','@ab'),('@run2','@b','@ac');
      INSERT INTO agent_actions (id,"actionType",provenance,result,"targetType","targetId") VALUES
        ('@ab','CREATE_ENTRY','{"evidenceType":"TRUSTED_SOURCE"}','{"topicId":"@old"}','USER','@y'),
        ('@ac','CREATE_ENTRY','{"evidenceType":"MODEL_KNOWLEDGE"}',null,'TOPIC','@another');
    `);
    expect(data.oneOtherEntry).toMatchObject({ pairs: 2, published: 1, publishedWithSource: 1 });
  });

  it("boş paydayı oran veya puana dönüştürmez", () => {
    expect(measure("")).toMatchObject({
      runs: 0,
      withReadSnapshot: 0,
      byAction: [],
      oneOtherEntry: { pairs: 0 },
    });
  });

  it.each(["2999-12-24", "yesterday", "2024-02-31"])(
    "kapanmamış veya belirsiz pencereyi kabul etmez (%s)",
    (end) => {
      const result = run("", end);
      expect(result.status).toBe(3);
      expect(result.stdout).toBe("");
    },
  );
});
