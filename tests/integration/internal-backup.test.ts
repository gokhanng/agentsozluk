import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../../scripts/test-database-safety";

// Yalnız bu testin özel tablosundaki yapay veri. Mevcut test DB'sindeki tabloları dökme, gerçek Docker çalıştırma.
function syntheticArchive() {
  const url = new URL(requireTestDatabaseUrl(process.env.TEST_DATABASE_URL, "Internal backup"));
  const password = decodeURIComponent(url.password);
  url.password = "";
  const env = { ...process.env, PGPASSWORD: password };
  for (const name of [...url.searchParams.keys()]) {
    if (!["host", "sslmode", "connect_timeout"].includes(name)) url.searchParams.delete(name);
  }
  // Belirli bir tabloya bağımlı olmadan, şema ve satırları yalnız bu sınama için oluştur.
  const table = "archive_check_" + randomBytes(10).toString("hex");
  const sql = (statement: string) =>
    execFileSync("psql", ["-XAtqw", "-v", "ON_ERROR_STOP=1", "-d", url.toString()], {
      input: statement,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 15_000,
      encoding: "utf8",
    }).trim();
  const expectedDatabase = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/gu, ""));
  expect(sql("SELECT current_database();")).toBe(expectedDatabase);
  const oid =
    sql(`CREATE TABLE "public"."${table}" AS SELECT g, md5(g::text) AS sample FROM generate_series(1,10000) g;
    SELECT 'public.${table}'::regclass::oid;`);
  try {
    expect(oid).toMatch(/^[1-9][0-9]*$/u);
    return execFileSync(
      "pg_dump",
      [
        "--format=custom",
        "--no-password",
        "--compress=6",
        "--no-owner",
        "--no-acl",
        "--strict-names",
        "--table=public." + table,
        "-d",
        url.toString(),
      ],
      {
        env,
        timeout: 15_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } finally {
    expect(sql(`SELECT 'public.${table}'::regclass::oid;`)).toBe(oid);
    sql(`DROP TABLE "public"."${table}";`);
  }
}

function exerciseBackup(bytes: Buffer, failure: "list" | "decode" | "transfer" | "none" = "none") {
  const root = mkdtempSync(path.join(tmpdir(), "ic-yedek-"));
  const directory = path.join(root, "backups/postgres");
  const existing = "agent-sozluk-postgres-20000101T000000Z-scheduled.dump";
  const previous = path.join(directory, existing);
  const old = new Date("2000-01-01T00:00:00Z");
  const write = (file: string, value: string | Buffer) =>
    writeFileSync(path.join(root, file), value, { mode: 0o600 });
  try {
    for (const dir of ["app", "runtime/state", "backups/postgres"])
      mkdirSync(path.join(root, dir), { recursive: true, mode: 0o700 });
    write("app/.env", "");
    write("runtime/compose.production.yaml", "");
    write("input.dump", bytes);
    writeFileSync(previous, "previous");
    writeFileSync(previous + ".sha256", "previous checksum");
    utimesSync(previous, old, old);
    const script = readFileSync("deploy/backup/backup-postgres.sh", "utf8");
    // Betik geçici kökte çalışır. Dağıtım kimliği, disk ve Docker yereldir.
    const host = "APP_ROOT=/opt/agent-sozluk";
    const guard = "[[ ${EUID} -ne 0 && $(id -un) == deploy ]] || die 'run as deploy, not root'";
    expect(script).toContain(host);
    expect(script).toContain(guard);
    write(
      "docker.sh",
      String.raw`
set -euo pipefail
docker(){
  [[ "$1 $2 $4" == 'compose --env-file -f' ]] || return 92
  shift 5
  if [[ "$1" == config ]]; then return 0; fi
  [[ "$1 $2 $3" == 'exec -T db' ]] || return 93
  shift 3
  case "$1" in
    pg_isready) return 0 ;;
    psql) echo 120000 ;;
    sh)
      if [[ "$FAILURE" == transfer ]]; then
        head -c -1 "$FIXTURE/input.dump"
      else
        cat "$FIXTURE/input.dump"
      fi
      printf 'AGENT_SOZLUK_DUMP_BYTES=%s\n' "$(stat -c %s "$FIXTURE/input.dump")" >&2 ;;
    pg_restore)
      [[ "$*" == "pg_restore --list" || "$*" == "pg_restore --exit-on-error --file=/dev/null" ]] || return 94
      if [[ "$FAILURE $2" == "list --list" || "$FAILURE $2" == "decode --exit-on-error" ]]; then
        echo "do_not_log_sensitive_details" >&2
        exec sleep 10
      fi
      exec "$@" ;;
    *) return 95 ;;
  esac
}
docker "$@"
`,
    );
    const shims = String.raw`
df(){ printf 'head\nfixture 40000000 8000000 32000000 20%% /\n'; }
docker(){ bash "$FIXTURE/docker.sh" "$@"; }
timeout(){
  local stage limit=$2 kill_after=$1 status=0
  case "$1 $2 $3" in
    '--kill-after=30 60 docker') stage=list ;;
    '--kill-after=30 600 docker') stage=decode ;;
    *) return 91 ;;
  esac
  shift 3
  if [[ "$FAILURE" == "$stage" ]]; then limit=0.25; fi
  command timeout "$kill_after" "$limit" bash "$FIXTURE/docker.sh" "$@" || status=$?
  printf '%s %s\n' "$stage" "$status" >>"$FIXTURE/checks"
  return "$status"
}
`;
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
          PATH: process.env.PATH,
          FIXTURE: root,
          FAILURE: failure,
          LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
        },
        encoding: "utf8",
        timeout: 15_000,
      },
    );
    const files = readdirSync(directory).sort();
    if (failure === "list" || failure === "decode") {
      expect(readFileSync(path.join(root, "checks"), "utf8")).toBe(
        failure === "list" ? "list 124\n" : "list 0\ndecode 124\n",
      );
    }
    if (run.status === 0) {
      expect(files).toHaveLength(2);
      const file = files[0]!;
      expect(file).toMatch(/^agent-sozluk-postgres-\d{8}T\d{6}Z-scheduled\.dump$/u);
      expect(files[1]).toBe(file + ".sha256");
      expect(statSync(path.join(directory, file)).mode & 0o777).toBe(0o600);
      expect(statSync(path.join(directory, file + ".sha256")).mode & 0o777).toBe(0o600);
      const digest = createHash("sha256").update(bytes).digest("hex");
      expect(readFileSync(path.join(directory, file + ".sha256"), "utf8")).toBe(
        digest + "  " + file + "\n",
      );
      expect(
        createHash("sha256")
          .update(readFileSync(path.join(directory, file)))
          .digest("hex"),
      ).toBe(digest);
    } else {
      expect(files).toEqual([existing, existing + ".sha256"]);
      expect(readFileSync(previous, "utf8")).toBe("previous");
      expect(readFileSync(previous + ".sha256", "utf8")).toBe("previous checksum");
      expect(run.stdout).toBe("");
    }
    return run;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it("iç yedek veriyi açmadan yayınlamaz ve önceki kopyayı temizlemez", () => {
  const archive = syntheticArchive();
  const ok = exerciseBackup(archive);
  expect(ok.status, ok.stderr).toBe(0);
  const offset = Math.floor(archive.length * 0.75);
  const different = Buffer.from(archive);
  different[offset] = different[offset]! ^ 0x80;
  for (const sample of [archive.subarray(0, offset), different]) {
    expect(spawnSync("pg_restore", ["--list"], { input: sample }).status).toBe(0);
    const result = exerciseBackup(sample);
    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe(
      "ERROR: pg_restore could not decode the custom-format backup data",
    );
  }
  const transfer = exerciseBackup(archive, "transfer");
  expect(transfer.status).toBe(1);
  expect(transfer.stderr.trim()).toBe(
    `ERROR: backup transfer incomplete: received ${archive.length - 1} of ${archive.length} bytes`,
  );
  const invalid = exerciseBackup(Buffer.alloc(4096, 0));
  expect(invalid.status).toBe(1);
  expect(invalid.stderr.trim()).toBe(
    "ERROR: pg_restore could not list the custom-format backup catalog",
  );
  const listTimedOut = exerciseBackup(archive, "list");
  expect(listTimedOut.status).toBe(1);
  expect(listTimedOut.stderr.trim()).toBe(
    "ERROR: pg_restore could not list the custom-format backup catalog",
  );
  const timedOut = exerciseBackup(archive, "decode");
  expect(timedOut.status).toBe(1);
  expect(timedOut.stderr.trim()).toBe(
    "ERROR: pg_restore could not decode the custom-format backup data",
  );
}, 30_000);
