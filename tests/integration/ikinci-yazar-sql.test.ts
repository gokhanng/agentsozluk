import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../scripts/test-database-safety";

// Geçici tablolar bağlantıyla silinir. Gerçek uygulama tabloları arama yoluna girmez.
const tables = `
SET search_path = pg_temp, pg_catalog;
SET TIME ZONE 'UTC';
CREATE TEMP TABLE topics(id text, "createdAt" timestamptz, status text DEFAULT 'ACTIVE', "mergedIntoId" text);
CREATE TEMP TABLE users(id text, kind text);
CREATE TEMP TABLE entries(
  id text, "topicId" text, "authorId" text, "createdAt" timestamptz, "publicId" int,
  origin text DEFAULT 'AGENT', status text DEFAULT 'ACTIVE', "deletedAt" timestamptz, "hiddenAt" timestamptz
);
CREATE TEMP TABLE seed_entry_visibility("entryId" text, suppressed boolean);
CREATE TEMP TABLE agent_runs(
  id text, "agentProfileId" text, "createdAt" timestamptz, "perceptionSummary" jsonb,
  "runType" text DEFAULT 'NORMAL_WAKE', trigger text DEFAULT 'STOCHASTIC_TICK'
);
CREATE TEMP TABLE agent_run_model_selection("runId" text, provider text);
CREATE TEMP TABLE agent_content_records("runId" text, "entryId" text, "actionId" text);
CREATE TEMP TABLE agent_actions(
  id text, "actionType" text, provenance jsonb, "runId" text, "agentProfileId" text,
  "actionStatus" text, "rejectionCode" text
);
`;

const query = readFileSync("scripts/olcum/ikinci-yazar.sql", "utf8");
function run(fixtures: string, end = "2024-12-24") {
  const url = new URL(requireTestDatabaseUrl(process.env.TEST_DATABASE_URL, "ikinci-yazar"));
  const password = decodeURIComponent(url.password);
  url.password = "";
  url.searchParams.delete("schema");
  url.searchParams.delete("connection_limit");
  const result = spawnSync(
    "psql",
    ["-XAtqw", "-v", "ON_ERROR_STOP=1", "-v", `end_utc=${end}`, "-d", url.toString()],
    {
      input: tables + fixtures + "\n" + query,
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
  it("ikinci sırayı değil ilk farklı yazarı bulur, tam 168. saati ve görünmeyenleri dışarıda tutar", () => {
    const data = measure(`
      INSERT INTO topics VALUES ('one','2024-12-10','ACTIVE',null),('two','2024-12-16','ACTIVE',null),
        ('merged','2024-12-16','ACTIVE','two'),('late','2024-12-17','ACTIVE',null),('none','2024-12-16','ACTIVE',null);
      INSERT INTO entries VALUES
        ('e0','one','writer-two','2024-12-10',0,'AGENT','HIDDEN'); INSERT INTO entries VALUES
        ('e1','one','writer-one','2024-12-10',1),('e2','one','writer-one','2024-12-10',2),
        ('e3','one','writer-two','2024-12-16 23:59:59.999',3),('e4','one','writer-three','2024-12-16 23:59:59.999',4),
        ('e5','two','writer-one','2024-12-16',5),('e6','two','writer-two','2024-12-23',6),
        ('e7','two','writer-two','2024-12-17',7),('e8','two','writer-two','2024-12-18',8),
        ('e9','two','writer-two','2024-12-19',9),('e10','merged','writer-one','2024-12-16',10),
        ('e11','late','writer-one','2024-12-17',11),('e12','none','writer-one','2024-12-16',12);
      UPDATE entries SET "hiddenAt"=now() WHERE id IN ('e8','e12');
      UPDATE entries SET "deletedAt"=now() WHERE id='e9';
      INSERT INTO seed_entry_visibility VALUES ('e7',true),('e3',false);
      INSERT INTO agent_content_records VALUES ('old','e3','a3'),('old','e4','a4');
      INSERT INTO agent_actions VALUES ('a3','CREATE_ENTRY','{"evidenceType":"USER_ENTRY"}'),
        ('a4','CREATE_ENTRY','{"evidenceType":"MODEL_KNOWLEDGE"}');
    `);
    expect(data.readOnly).toBe("on");
    expect(data.previousWeek168h).toEqual({
      topics: 2,
      withSecondWriter: 1,
      secondWriters: 1,
      model: 0,
      source: 0,
      entry: 1,
    });
  });

  it("son algıda koşu × başlığı tek sayar, ilk atıfla eşleşir ve yayına göre örnek seçmez", () => {
    const data = measure(`
      INSERT INTO topics (id,"createdAt") VALUES ('t','2024-12-12'),('other','2024-12-18'),('new','2024-12-17');
      INSERT INTO users VALUES ('u','AGENT');
      INSERT INTO entries VALUES ('first','t','v','2024-12-12',1),('reply','t','u','2024-12-17',2),
        ('start','new','u','2024-12-17',3),('suppressed','other','u','2024-12-18',4);
      INSERT INTO seed_entry_visibility VALUES ('suppressed',true);
      INSERT INTO agent_runs VALUES
        ('prev','writer-one','2024-12-12','{"sourceItems":[
          {"itemId":"x","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE"},
          {"itemId":"y","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE"},
          {"itemId":"unused","canonicalUrl":"https://PRIVATE/2","safeText":"OTHER"}
        ]}'),
        ('r','writer-two','2024-12-17','{"readTopics":[
          {"id":"t","visibleEntryCount":1,"entries":[{"id":"first","mine":false}]},
          {"id":"t","visibleEntryCount":1,"entries":[{"id":"first","mine":false}]},
          {"id":"mine","visibleEntryCount":1,"entries":[{"id":"reply","mine":true}]},
          {"id":"wrong","visibleEntryCount":1,"entries":{"bad":true}},
          {"id":"mixed","visibleEntryCount":1,"entries":[{"id":"a","mine":false}]},
          {"id":"mixed","visibleEntryCount":1,"entries":[{"id":"b","mine":false}]},
          {"id":"str","visibleEntryCount":1,"entries":[{"id":"a","mine":"false"}]},
          {"id":"many","visibleEntryCount":2,"entries":[{"id":"first","mine":false}]}
        ],"sourceItems":[
          {"itemId":"z","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE","sourceStatus":"TRUSTED"},
          {"itemId":"w","canonicalUrl":"https://PRIVATE/1","safeText":"PRIVATE","sourceStatus":"TRUSTED"}
        ]}'),
        ('abstain','writer-one','2024-12-23 23:59:59.999','{"readTopics":[
          {"id":"t","visibleEntryCount":1,"entries":[{"id":"first","mine":false}]},
          {"id":"other","visibleEntryCount":1,"entries":[{"id":"unresolved","mine":false}]}
        ],"sourceItems":[{"itemId":"unused","canonicalUrl":"https://PRIVATE/2","safeText":"OTHER"},
          {"sourceStatus":"TRUSTED","safeText":{}},{"sourceStatus":"TRUSTED","safeText":"   "}]}'),
        ('bad','writer-three','2024-12-19','{"sourceItems":null,"readTopics":{}}'),
        ('provider','writer-three','2024-12-19',null),('ops','writer-three','2024-12-19',null),
        ('end','writer-three','2024-12-24',null);
      UPDATE agent_runs SET "runType"='MANUAL' WHERE id='ops';
      INSERT INTO agent_run_model_selection SELECT id, CASE WHEN id='provider' THEN 'OTHER' ELSE 'CHATGPT' END FROM agent_runs;
      INSERT INTO agent_content_records VALUES
        ('prev','first','a'),('r','reply','b'),('r','start','c'),('r','suppressed','d');
      INSERT INTO agent_actions VALUES
        ('a','CREATE_ENTRY','{"evidenceType":"MULTIPLE_SOURCES","evidenceIds":["x","y"]}'),
        ('b','CREATE_ENTRY','{"evidenceType":"TRUSTED_SOURCE"}'),
        ('c','CREATE_TOPIC_WITH_ENTRY','{"evidenceType":"MODEL_KNOWLEDGE"}'),
        ('d','CREATE_ENTRY',null);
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
        ('r','writer-one','2024-12-17','{"actionFeedback":[{"actionId":"a","executionStatus":"REJECTED"}]}'),
        ('s','writer-one','2024-12-18','{"actionFeedback":[
          {"actionId":"a","executionStatus":"REJECTED","reason":"SOURCE_NUMBER_EVIDENCE_REQUIRED"},
          {"actionId":"b","executionStatus":"SUCCEEDED"}]}'),
        ('t','writer-one','2024-12-19','{"actionFeedback":[
          {"actionId":"a","executionStatus":"REJECTED","reason":null},
          {"actionId":"c","executionStatus":"REJECTED","reason":"PRIVATE"}]}'),
        ('u','writer-two','2024-12-19','{"actionFeedback":[{"actionId":"a","executionStatus":"REJECTED"}]}');
      INSERT INTO agent_run_model_selection SELECT id,'CHATGPT' FROM agent_runs;
      INSERT INTO agent_actions VALUES
        ('a','CREATE_ENTRY',null,'r','writer-one','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('b','CREATE_ENTRY',null,'r','writer-one','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('c','CREATE_ENTRY',null,'r','writer-one','REJECTED','SOURCE_DIRECT_QUOTE_UNSUPPORTED'),
        ('d','CREATE_ENTRY',null,'r','writer-two','REJECTED','SOURCE_EXACT_NUMBER_UNSUPPORTED'),
        ('e','CREATE_ENTRY',null,'r','writer-one','REJECTED','PRIVATE');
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
