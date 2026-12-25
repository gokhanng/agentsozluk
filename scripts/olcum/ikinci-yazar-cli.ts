import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { privateDirectory, readPrivate } from "../contract-pilot/files";
import { blindSheet, drawPairs, evaluatePairs, pilotBudget } from "./ikinci-yazar";

function privatePath(file: string) {
  const target = path.resolve(file);
  const directory = path.dirname(target);
  privateDirectory(directory);
  if (realpathSync(directory) !== directory || path.basename(target) === ".git")
    throw new Error("D_INPUT_OR_FILE_INVALID");
  for (let dir = directory; ; dir = path.dirname(dir)) {
    if (lstatSync(path.join(dir, ".git"), { throwIfNoEntry: false }))
      throw new Error("D_INPUT_OR_FILE_INVALID");
    if (dir === path.dirname(dir)) break;
  }
  return target;
}

function load(file: string): unknown {
  const source = privatePath(file);
  const info = lstatSync(source);
  if (!info.isFile() || info.nlink !== 1) throw new Error("D_INPUT_OR_FILE_INVALID");
  return JSON.parse(readPrivate(source));
}

function save(file: string, value: unknown) {
  const target = privatePath(file);
  const directory = path.dirname(target);
  const temporary = path.join(directory, "." + randomUUID() + ".tmp");
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Aynı dizinde eksiksiz dosyayı yayımla. Mevcut hedefe dokunma.
    linkSync(temporary, target);
  } finally {
    unlinkSync(temporary);
  }
  const parent = openSync(directory, "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}

function run() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "budget" && !args.length) {
    const budget = pilotBudget();
    if (!budget.fits) process.exitCode = 2;
    return budget;
  }
  if (command === "draw" && args.length === 2) {
    const { key, commitment } = drawPairs(load(args[0]!));
    save(args[1]!, key);
    return { commitment };
  }
  if (command === "sheet" && (args.length === 4 || args.length === 5)) {
    const { sheet, formHash, sheetHash } = blindSheet(
      load(args[0]!),
      args[1]!,
      load(args[2]!),
      args[4] === undefined ? undefined : load(args[4]),
    );
    save(args[3]!, sheet);
    return { pairs: sheet.length, formHash, sheetHash };
  }
  if (command === "score" && (args.length === 3 || args.length === 4)) {
    return evaluatePairs(
      load(args[0]!),
      args[1]!,
      load(args[2]!),
      args[3] === undefined ? undefined : load(args[3]),
    );
  }
  throw new Error("D_USAGE");
}

try {
  process.stdout.write(JSON.stringify(run(), null, 2) + "\n");
} catch (error) {
  // Girdi, dosya yolu, metin ve Zod ayrıntıları konsola gitmez.
  console.error(
    error instanceof Error && /^D_[A-Z_]+$/u.test(error.message)
      ? error.message
      : "D_INPUT_OR_FILE_INVALID",
  );
  process.exitCode = 1;
}
