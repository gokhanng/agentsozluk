import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../scripts/test-database-safety";

// Prisma'ya özgü seçenekler libpq'ya gitmez. Parola argv'de veya hata metninde bulunmaz.
function connection(raw: string, root: string, inherited: NodeJS.ProcessEnv) {
  const url = new URL(requireTestDatabaseUrl(raw, "Internal backup"));
  const database = decodeURIComponent(url.pathname.slice(1));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: inherited.PATH,
    HOME: inherited.HOME,
    LD_LIBRARY_PATH: inherited.LD_LIBRARY_PATH,
    ...Object.fromEntries(Object.entries(inherited).filter(([key]) => /^PG[A-Z_]+$/u.test(key))),
  };
  for (const name of [...url.searchParams.keys()]) {
    if (
      ![
        "host",
        "port",
        "connect_timeout",
        "sslmode",
        "sslrootcert",
        "sslcert",
        "sslkey",
        "options",
        "application_name",
      ].includes(name)
    )
      url.searchParams.delete(name);
  }
  if (url.password) {
    const host = url.searchParams.get("host") || url.hostname;
    const values = [
      host.startsWith("/") ? "localhost" : host.replace(/^\[|\]$/gu, ""),
      url.searchParams.get("port") || url.port || "5432",
      database,
      decodeURIComponent(url.username),
      decodeURIComponent(url.password),
    ];
    if (values.some((v) => /[\r\n]/u.test(v))) throw new Error("Unsupported pgpass value");
    delete env.PGPASSWORD;
    env.PGPASSFILE = path.join(root, "pgpass");
    writeFileSync(
      env.PGPASSFILE,
      values.map((v) => v.replaceAll("\\", "\\\\").replaceAll(":", "\\:")).join(":") + "\n",
      { mode: 0o600, flag: "wx" },
    );
    url.password = "";
  }
  return { database, env, address: url.toString() };
}

function withTestDatabase<T>(exercise: (db: ReturnType<typeof testClient>) => T) {
  const root = mkdtempSync(path.join(tmpdir(), "ic-yedek-pg-"));
  try {
    const db = testClient(root);
    expect(db.sql("SELECT current_database();")).toBe(db.database);
    return exercise(db);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function testClient(root: string) {
  const { database, env, address } = connection(
    process.env.TEST_DATABASE_URL ?? "",
    root,
    process.env,
  );
  function run(program: string, args: string[], input?: string) {
    const result = spawnSync(program, [...args, "-d", address], {
      env,
      input,
      timeout: 15_000,
      killSignal: "SIGKILL",
      maxBuffer: 4 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error(program + " test failed");
    return result.stdout;
  }
  return {
    database,
    sql: (statement: string) =>
      run("psql", ["-XAtqw", "-v", "ON_ERROR_STOP=1"], statement).toString().trim(),
    dump: (table: string) =>
      run("pg_dump", [
        "--format=custom",
        "--no-password",
        "--compress=6",
        "--no-owner",
        "--no-acl",
        "--strict-names",
        "--table=" + table,
      ]),
  };
}

// Her deneme için ayrı şema. Yalnız bu işin aynı sahip ve işaretli şeması temizlenir.
// İşlem COMMIT'ten sonra kopsa bile temizlik psql çıktısını almış olmayı gerektirmez.
function syntheticArchive(
  db: ReturnType<typeof testClient>,
  schema: string,
  table: "sample" | "missing" = "sample",
) {
  if (!/^archive_check_[\da-f]{20}$/u.test(schema)) throw new Error("Invalid private schema");
  const marker = randomBytes(16).toString("hex");
  let failure: unknown;
  try {
    const oid = db.sql(`BEGIN;
      CREATE SCHEMA "${schema}";
      COMMENT ON SCHEMA "${schema}" IS '${marker}';
      CREATE TABLE "${schema}".sample AS SELECT g, md5(g::text) AS sample FROM generate_series(1,10000) g;
      SELECT '${schema}.sample'::regclass::oid;
      COMMIT;`);
    expect(oid).toMatch(/^[1-9][0-9]*$/u);
    return db.dump(schema + "." + table);
  } catch (cause) {
    failure = cause;
    throw cause;
  } finally {
    try {
      db.sql(`DO $cleanup$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='${schema}'
          AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='${marker}') THEN
          DROP TABLE "${schema}".sample;
          DROP SCHEMA "${schema}";
        END IF;
      END $cleanup$;`);
    } catch (cleanup) {
      if (failure)
        throw new AggregateError([failure, cleanup], "Private fixture and cleanup failed");
      throw cleanup;
    }
  }
}

function privateSchema() {
  return "archive_check_" + randomBytes(10).toString("hex");
}

it("yardımcı süreç parolayı argümana taşımaz, dışarıdan verilen libpq ayarlarını korur", () => {
  const root = mkdtempSync(path.join(tmpdir(), "ic-yedek-ayar-"));
  try {
    const args =
      "postgresql://tester@localhost/synthetic_test?sslmode=require&sslrootcert=fixture&connection_limit=1&schema=public";
    const config = connection(args, root, { NODE_ENV: "test", PGPASSFILE: "existing" });
    expect(config.env.PGPASSFILE).toBe("existing");
    expect(config.address).toBe(
      "postgresql://tester@localhost/synthetic_test?sslmode=require&sslrootcert=fixture",
    );
    const protectedConfig = connection(args.replace("tester@", "tester:fake%3Avalue@"), root, {
      NODE_ENV: "test",
    });
    expect(protectedConfig.address === config.address).toBe(true);
    expect(protectedConfig.env.PGPASSWORD === undefined).toBe(true);
    expect(statSync(protectedConfig.env.PGPASSFILE!).mode & 0o777).toBe(0o600);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("pg_dump hata verse de yalnız kendi özel şemasını kaldırır", () => {
  withTestDatabase((db) => {
    const schema = privateSchema();
    expect(() => syntheticArchive(db, schema, "missing")).toThrow("pg_dump test failed");
    expect(
      db.sql(
        `SELECT to_regnamespace('${schema}') IS NULL AND to_regclass('public.${schema}') IS NULL;`,
      ),
    ).toBe("t");
  });
});

type Failure =
  | "list"
  | "decode"
  | "client-list"
  | "client-decode"
  | "publish-checksum"
  | "publish-dump"
  | "publish-term"
  | "no-busybox"
  | "host-no-timeout"
  | "transfer"
  | "missing"
  | "HUP"
  | "INT"
  | "TERM"
  | "none";
function exerciseBackup(bytes: Buffer, healthy: Buffer, failure: Failure = "none") {
  const root = mkdtempSync(path.join(tmpdir(), "ic-yedek-"));
  const directory = path.join(root, "backups/postgres");
  const old = "agent-sozluk-postgres-20000101T000000Z-scheduled.dump";
  const recent = "agent-sozluk-postgres-20000102T000000Z-pre-release.dump";
  function write(file: string, data: string | Buffer) {
    writeFileSync(path.join(root, file), data, { mode: 0o600 });
  }
  const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  const checksum = (data: Buffer, name: string) => digest(data) + "  " + name + "\n";
  function expectDump(file: string, data: Buffer) {
    const full = path.join(directory, file);
    expect(statSync(full).mode & 0o777).toBe(0o600);
    expect(statSync(full + ".sha256").mode & 0o777).toBe(0o600);
    expect(readFileSync(full + ".sha256", "utf8")).toBe(checksum(data, file));
    expect(digest(readFileSync(full))).toBe(digest(data));
  }
  try {
    for (const dir of ["app", "runtime/state", "backups/postgres", "bin"])
      mkdirSync(path.join(root, dir), { recursive: true, mode: 0o700 });
    write("app/.env", "");
    write("runtime/compose.production.yaml", "");
    write("input.dump", bytes);
    if (failure === "host-no-timeout") {
      writeFileSync(
        path.join(root, "bin/busybox"),
        '#!/bin/sh\nif [ "$1" = timeout ]; then echo missing >> "$FIXTURE/probe"; fi\nexit 127\n',
        { mode: 0o700 },
      );
    }
    for (const [name, hours] of [
      [old, 48],
      [recent, 1],
    ] as const) {
      write("backups/postgres/" + name, healthy);
      write("backups/postgres/" + name + ".sha256", checksum(healthy, name));
      const when = new Date(Date.now() - hours * 3600_000);
      utimesSync(path.join(directory, name), when, when);
    }
    const script = readFileSync("deploy/backup/backup-postgres.sh", "utf8");
    const host = "APP_ROOT=/opt/agent-sozluk";
    const guard = "[[ ${EUID} -ne 0 && $(id -un) == deploy ]] || die 'run as deploy, not root'";
    expect(script).toContain(host);
    expect(script).toContain(guard);
    // setsid, Docker istemcisinin süreç grubundan ayrı bir doğrulayıcı çalıştırır.
    // BusyBox yoksa yalnız bu testte GNU --foreground ile eşdeğer tek süreci süreyle sınırla.
    write(
      "validate.sh",
      String.raw`
set -euo pipefail
[[ -p /dev/stdin ]] || exit 95
[[ "$1 $2 $3 $4 $5" == '/bin/busybox nice -n 10 /bin/busybox' ]] || exit 97
shift 5
if [[ "$FAILURE" == no-busybox ]]; then exit 127; fi
case "$*" in
  'timeout -s KILL 60 pg_restore --list') stage=list ;;
  'timeout -s KILL 600 pg_restore --exit-on-error --file=/dev/null') stage=decode ;;
  *) exit 96 ;;
esac
shift
if [[ "$FAILURE" == "$stage" ]]; then
  set -- "$1" "$2" 1 bash -c 'echo "$$" > "$FIXTURE/validator-pid"; echo do_not_log_sensitive_details >&2; exec sleep 8'
fi
if [[ "$stage" == decode && "$FAILURE" =~ ^(TERM|HUP|INT)$ ]]; then
  kill -s "$FAILURE" "$BACKUP_PID"
  exit 0
fi
if busybox timeout -s KILL 1 true </dev/null >/dev/null 2>&1; then
  exec nice -n 10 busybox timeout "$@"
fi
exec nice -n 10 timeout --foreground "$@"
`,
    );
    write(
      "docker.sh",
      String.raw`
set -euo pipefail
[[ "$1 $2 $4" == 'compose --env-file -f' ]] || exit 91
shift 5
if [[ "$1" == config ]]; then exit 0; fi
[[ "$1 $2 $3" == 'exec -T db' ]] || exit 92
shift 3
case "$1" in
  pg_isready) exit 0 ;;
  psql) echo 120000 ;;
  sh)
    if [[ "$FAILURE" == transfer ]]; then
      head -c -1 "$FIXTURE/input.dump"
    else
      cat "$FIXTURE/input.dump"
    fi
    printf 'AGENT_SOZLUK_DUMP_BYTES=%s\n' "$(stat -c %s "$FIXTURE/input.dump")" >&2 ;;
  /bin/busybox)
    if [[ "$FAILURE" == "client-$HOST_STAGE" ]]; then exec sleep 8; fi
    # --list bütün boruyu tüketmeden dönebilir.
    (cat || true) | setsid --wait bash "$FIXTURE/validate.sh" "$@" ;;
  *) exit 93 ;;
esac
`,
    );
    const shims = String.raw`
export BACKUP_PID=$BASHPID
df(){ printf 'head\nfixture 40000000 8000000 32000000 20%% /\n'; }
docker(){ bash "$FIXTURE/docker.sh" "$@"; }
if [[ "$FAILURE" == publish-* ]]; then
  mv(){
    if [[ "$4" == *.sha256 ]]; then
      if [[ "$FAILURE" == publish-checksum ]]; then return 1; fi
      command mv "$@" || return 1
      if [[ "$FAILURE" == publish-term ]]; then kill -TERM "$BACKUP_PID" "$BASHPID"; fi
    else
      [[ -f "$4.sha256" && "$FAILURE" != publish-dump ]] || return 1
      command mv "$@"
    fi
  }
fi
if [[ "$FAILURE" == missing ]]; then
  PATH="$FIXTURE/bin"
else
  timeout(){
    local stage limit=$2 kill_after=$1 status=0
    case "$1 $2 $3" in
      '--kill-after=30 90 docker') stage=list ;;
      '--kill-after=30 630 docker') stage=decode ;;
      *) return 94 ;;
    esac
    shift 3
    if [[ "$FAILURE" == "client-$stage" ]]; then limit=1; fi
    HOST_STAGE="$stage" command timeout "$kill_after" "$limit" bash "$FIXTURE/docker.sh" "$@" || status=$?
    printf '%s %s\n' "$stage" "$status" >>"$FIXTURE/checks"
    return "$status"
  }
fi
`;
    if (failure === "missing") {
      for (const tool of "awk chmod date find flock grep id mv rm sed sha256sum stat".split(" ")) {
        symlinkSync("/usr/bin/" + tool, path.join(root, "bin", tool));
      }
    }
    const run = spawnSync(
      "bash",
      [
        "--noprofile",
        "--norc",
        "-c",
        script.replace(host, 'APP_ROOT="$FIXTURE"').replace(guard, () => shims),
      ],
      {
        cwd: root,
        env: {
          NODE_ENV: "test",
          PATH:
            failure === "host-no-timeout"
              ? path.join(root, "bin") + path.delimiter + process.env.PATH
              : process.env.PATH,
          FIXTURE: root,
          FAILURE: failure,
          LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
        },
        encoding: "utf8",
        timeout: 15_000,
        killSignal: "SIGKILL",
      },
    );
    const files = readdirSync(directory).sort();
    if (failure === "host-no-timeout") {
      expect(readFileSync(path.join(root, "probe"), "utf8")).toContain("missing");
    }
    expectDump(recent, healthy);
    if (run.status === 0 || failure === "publish-term") {
      const file = files.find((name) => name !== old && name !== recent && name.endsWith(".dump"));
      expect(file).toMatch(/^agent-sozluk-postgres-\d{8}T\d{6}Z-scheduled\.dump$/u);
      const expected = [recent, recent + ".sha256", file, file + ".sha256"];
      if (failure === "publish-term") {
        expectDump(old, healthy);
        expected.push(old, old + ".sha256");
      }
      expect(files).toEqual(expected.sort());
      expectDump(file!, bytes);
      expect(readFileSync(path.join(root, "checks"), "utf8")).toBe("list 0\ndecode 0\n");
      expect(run.stdout).toMatch(
        /^pg_restore list ok seconds=\d+\npg_restore decode ok seconds=\d+\n/u,
      );
      expect(run.stdout.includes("PostgreSQL backup completed:")).toBe(run.status === 0);
    } else {
      expect(files).toEqual([old, old + ".sha256", recent, recent + ".sha256"].sort());
      expectDump(old, healthy);
      expect(run.stdout).toMatch(
        /^(?:pg_restore list ok seconds=\d+\n(?:pg_restore decode ok seconds=\d+\n)?)?$/u,
      );
    }
    const validator =
      failure === "list" || failure === "decode"
        ? Number(readFileSync(path.join(root, "validator-pid"), "utf8"))
        : undefined;
    return { status: run.status, stderr: run.stderr.trim(), signal: run.signal, validator };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

let sample: Buffer | undefined;
function archive() {
  sample ??= withTestDatabase((db) => syntheticArchive(db, privateSchema()));
  return sample;
}

it("iç yedek veriyi çözdükten sonra yayınlar, yalnız süresi dolan kopyayı temizler", () => {
  const data = archive();
  expect(data.length).toBeGreaterThan(1024);
  expect(exerciseBackup(data, data)).toEqual({ status: 0, stderr: "", signal: null });
});

it("yalnız test makinesinde BusyBox süre komutu eksikse GNU ile benzetimi tamamlar", () => {
  const data = archive();
  expect(exerciseBackup(data, data, "host-no-timeout")).toEqual({
    status: 0,
    stderr: "",
    signal: null,
  });
});

it("konteynerde BusyBox yoksa başka süre aracına geçmeden durur", () => {
  const data = archive();
  expect(exerciseBackup(data, data, "no-busybox")).toMatchObject({
    status: 1,
    stderr: "ERROR: pg_restore list failed (exit=127)",
  });
});

it.each(["publish-checksum", "publish-dump"] as const)(
  "kalıcı dosya taşınamazsa yalnız önceki iki çift kalır (%s)",
  (failure) => {
    const data = archive();
    expect(exerciseBackup(data, data, failure)).toMatchObject({
      status: 1,
      stderr: "ERROR: backup publication failed",
    });
  },
);

it("iki taşıma arasındaki TERM ile çifti tamamlar ama eski dökümü temizlemez", () => {
  const data = archive();
  expect(exerciseBackup(data, data, "publish-term")).toEqual({
    status: 143,
    stderr: "",
    signal: null,
  });
});

it.each(["eksik", "tek bit"])(
  "kataloğu okunabilen bozuk sıkıştırılmış veri bloğunu reddeder (%s)",
  (kind) => {
    const data = archive();
    const offset = Math.floor(data.length * 0.75);
    const copy = Buffer.from(data);
    copy[offset] = copy[offset]! ^ 0x80;
    const invalid = kind === "eksik" ? data.subarray(0, offset) : copy;
    expect(spawnSync("pg_restore", ["--list"], { input: invalid, timeout: 5_000 }).status).toBe(0);
    expect(exerciseBackup(invalid, data)).toEqual({
      status: 1,
      signal: null,
      stderr: "ERROR: pg_restore decode failed (exit=1)",
    });
  },
);

it("veri çözmenin katalogdaki SQL metnini doğrulamadığını gösterir", () => {
  const copy = Buffer.from(archive());
  const offset = copy.indexOf("CREATE TABLE ");
  expect(offset).toBeGreaterThan(0);
  copy[offset] = "X".charCodeAt(0);
  for (const args of [["--list"], ["--exit-on-error", "--file=/dev/null"]]) {
    expect(spawnSync("pg_restore", args, { input: copy, timeout: 5000 }).status).toBe(0);
  }
});

it("aktarımı, geçersiz kataloğu ve eksik süre aracını aynı hata olarak bildirmez", () => {
  const data = archive();
  expect(exerciseBackup(data, data, "transfer")).toMatchObject({
    status: 1,
    stderr: `ERROR: backup transfer incomplete: received ${data.length - 1} of ${data.length} bytes`,
  });
  expect(exerciseBackup(Buffer.alloc(4096, 0), data)).toMatchObject({
    status: 1,
    stderr: "ERROR: pg_restore list failed (exit=1)",
  });
  expect(exerciseBackup(data, data, "missing")).toMatchObject({
    status: 1,
    stderr: "ERROR: required command is missing: timeout",
  });
});

it.each([
  ["list", "list", 137],
  ["decode", "decode", 137],
  ["client-list", "list", 124],
  ["client-decode", "decode", 124],
] as const)(
  "ayrı doğrulayıcı ve Docker istemci süre sınırlarından biri dolunca kopyaları korur (%s)",
  async (failure, stage, rc) => {
    const data = archive();
    const { validator, ...result } = exerciseBackup(data, data, failure);
    expect(result).toEqual({
      status: 1,
      signal: null,
      stderr: `ERROR: pg_restore ${stage} failed (exit=${rc})`,
    });
    if (rc === 137) {
      expect(Number.isInteger(validator) && validator! > 1).toBe(true);
      // Sinyal 0 yalnız varlığı yoklar. Sekiz saniyelik beklemeden çok önce işlem bitmeli.
      await expect
        .poll(
          () => {
            try {
              process.kill(validator!, 0);
              return "alive";
            } catch (error) {
              return (error as NodeJS.ErrnoException).code;
            }
          },
          { timeout: 1500 },
        )
        .toBe("ESRCH");
    }
  },
);
it.each([
  ["TERM", 143],
  ["HUP", 129],
  ["INT", 130],
] as const)(
  "doğrulama beklerken %s gelirse yayınlamadan çıkar ve geçici dosyaları temizler",
  (failure, code) => {
    const data = archive();
    expect(exerciseBackup(data, data, failure)).toEqual({ status: code, signal: null, stderr: "" });
  },
);
