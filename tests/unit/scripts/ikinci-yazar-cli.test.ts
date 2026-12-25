import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hash } from "../../../scripts/contract-pilot/files";
import { contextHash, type drawPairs } from "../../../scripts/olcum/ikinci-yazar";

type Key = ReturnType<typeof drawPairs>["key"];
const cases = Array.from({ length: 12 }, (_, i) => ({
  topicHash: hash("konu" + i),
  view: { title: "BAŞLIK " + i, first: "ÖZEL ilk", excerpts: [], snapshotHash: hash("algı" + i) },
}));
const readerHash = hash("okur");
const input = { readerHash, protocolHash: hash("protokol"), cases };
let root: string;

function file(name: string) {
  return join(root, name);
}

function save(name: string, value: unknown) {
  writeFileSync(file(name), JSON.stringify(value), { mode: 0o600 });
  return file(name);
}

function cli(...args: string[]) {
  const result = spawnSync(
    "bash",
    [
      "-c",
      'umask 0022; exec "$@"',
      "_",
      process.execPath,
      "--import",
      "tsx",
      "scripts/olcum/ikinci-yazar-cli.ts",
      ...args,
    ],
    { encoding: "utf8", timeout: 10_000, env: { PATH: process.env.PATH, NODE_ENV: "test" } },
  );
  expect(result.error).toBeUndefined();
  expect(result.stderr + result.stdout).not.toContain("ÖZEL");
  expect(result.stderr + result.stdout).not.toContain(root);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function denied(...args: string[]) {
  expect(cli(...args)).toEqual({ status: 1, stderr: "D_INPUT_OR_FILE_INVALID\n", stdout: "" });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ikinci-yazar-"));
  chmodSync(root, 0o700);
});

afterEach(() => rmSync(root, { force: true, recursive: true }));

describe("D · işlem sınırı ve özel dosyalar", () => {
  it("çağrı kilidini çıkış koduyla bildirir, komut ve JSON hatasını maskeler", () => {
    const budget = cli("budget");
    expect(budget.status).toBe(2);
    expect(JSON.parse(budget.stdout)).toMatchObject({ fits: false, minimumCalls: 48 });
    expect(cli("budget", "ÖZEL").stderr).toBe("D_USAGE\n");
    denied("draw", save("girdi", { ...input, ek: "ÖZEL" }), file("anahtar"));
    writeFileSync(file("girdi"), "{ÖZEL");
    denied("draw", file("girdi"), file("anahtar"));
    expect(existsSync(file("anahtar"))).toBe(false);
  }, 20_000);

  it("özeti veya algısı değişse de aynı Türkçe başlığı iki kez çekmez", () => {
    const changed = structuredClone(input);
    changed.cases[11]!.view.title = "  baş\u200Dlık\t  0  ";
    const result = cli("draw", save("girdi", changed), file("anahtar"));
    expect(result).toEqual({ status: 1, stdout: "", stderr: "D_DUPLICATE_CASE\n" });
    expect(existsSync(file("anahtar"))).toBe(false);
  });

  it("girdi ve çıktıda ortak dizini, depoyu, bağlantıları ve ikinci yazmayı engeller", () => {
    const src = save("girdi", input);
    const dst = file("anahtar");
    mkdirSync(file("ortak"));
    chmodSync(file("ortak"), 0o755);
    denied("draw", save("ortak/veri", input), dst);
    denied("draw", src, file("ortak/anahtar"));
    mkdirSync(file("depo"));
    mkdirSync(file("depo/gizli"), { mode: 0o700 });
    save("depo/.git", "gitdir: ../diger");
    denied("draw", save("depo/gizli/veri", input), dst);
    denied("draw", src, file("depo/gizli/anahtar"));
    symlinkSync(file("depo"), file("takma"));
    denied("draw", src, file("takma/gizli/anahtar"));
    symlinkSync(src, file("bag"));
    denied("draw", file("bag"), dst);
    denied("draw", src, file("bag"));
    linkSync(src, file("ikinci"));
    denied("draw", src, dst);
    rmSync(file("ikinci"));
    chmodSync(src, 0o644);
    denied("draw", src, dst);
    chmodSync(src, 0o600);
    expect(cli("draw", src, dst).status).toBe(0);
    const original = readFileSync(dst);
    denied("draw", src, dst);
    expect(readFileSync(dst)).toEqual(original);
    expect(readdirSync(root).sort()).toEqual(["anahtar", "bag", "depo", "girdi", "ortak", "takma"]);
  }, 30_000);

  it("iki setin numarası, makbuzu ve saklı puanları CLI boyunca korunur", () => {
    const keyFile = file("anahtar");
    const result = cli("draw", save("girdi", input), keyFile);
    expect(result.status).toBe(0);
    const { commitment } = JSON.parse(result.stdout) as { commitment: string };
    const key = JSON.parse(readFileSync(keyFile, "utf8")) as Key;
    expect(hash(JSON.stringify(key))).toEqual(commitment);
    expect(readFileSync(keyFile, "utf8")).not.toContain("ÖZEL");
    const rate = (addedValue: number) => ({ accuracy: 5, addedValue, voice: 3, repetition: 1 });
    for (const phase of ["first", "holdout"] as const) {
      const pairs = key[phase].map(({ contextHash, candidate }) => ({
        contextHash,
        current: "TEXT",
        candidate: "TEXT",
        safety: "CLEARED",
        ballot: {
          preference: candidate,
          A: rate(candidate === "A" ? 4 : 3),
          B: rate(candidate === "B" ? 4 : 3),
        },
      }));
      const material = key[phase].map((c) => ({
        ...cases.find(({ view }) => contextHash(view) === c.contextHash)!.view,
        current: "ÖZEL güncel",
        candidate: "ÖZEL aday",
        safety: "CLEARED",
      }));
      const dest = file(phase + "-okur");
      const sheet = cli(
        "sheet",
        keyFile,
        commitment,
        save(phase + "-metin", material),
        dest,
        ...(phase === "holdout" ? [file("first")] : []),
      );
      expect(sheet.status).toBe(0);
      const { formHash, sheetHash } = JSON.parse(sheet.stdout) as {
        formHash: string;
        sheetHash: string;
      };
      expect(JSON.parse(sheet.stdout)).toEqual({
        pairs: 6,
        formHash: hash(readFileSync(dest)),
        sheetHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
      });
      expect(readFileSync(dest, "utf8")).not.toMatch(
        /formHash|sheetHash|contextHash|CLEARED|candidate/u,
      );
      expect(JSON.parse(readFileSync(dest, "utf8"))).toHaveLength(6);
      for (const path of [dest, keyFile]) expect(statSync(path).mode & 0o777).toBe(0o600);
      save(phase, { readerHash, pairs, formHash, sheetHash });
      if (phase === "first") {
        const altered = save("degismis", {
          readerHash,
          pairs,
          formHash,
          sheetHash: hash("yanlış"),
        });
        const rejected = cli("score", keyFile, commitment, altered);
        expect(rejected.status).toBe(1);
        expect(rejected.stderr.trim()).toBe("D_SHEET_CHANGED");
        expect(rejected.stdout).toBe("");
        expect(JSON.parse(cli("score", keyFile, commitment, file(phase)).stdout)).toEqual({
          first: null,
          holdout: null,
          status: "FIRST_THRESHOLD_ONLY",
        });
      } else {
        const empty = save("bos", {
          readerHash,
          formHash,
          sheetHash,
          pairs: pairs.map((p) => ({ ...p, ballot: null })),
        });
        expect(
          JSON.parse(cli("score", keyFile, commitment, file("first"), empty).stdout),
        ).toMatchObject({
          status: "STOP_INCOMPLETE",
          first: null,
          holdout: { unanswered: 6, scores: null },
        });
        expect(
          JSON.parse(cli("score", keyFile, commitment, file("first"), file(phase)).stdout),
        ).toMatchObject({ status: "BOTH_THRESHOLDS_MET", holdout: { scores: { wins: 6 } } });
      }
    }
  }, 30_000);
});
