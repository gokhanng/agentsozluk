import { writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { privateDirectory, readPrivate } from "../contract-pilot/files";
import { blindSheet, contextHash, drawPairs, evaluatePairs, pilotBudget } from "./ikinci-yazar";

function load(file: string): unknown {
  return JSON.parse(readPrivate(file));
}

function save(file: string, value: unknown) {
  privateDirectory(path.dirname(path.resolve(file)));
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}

function run() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "budget" && !args.length) {
    const budget = pilotBudget();
    if (!budget.fits) process.exitCode = 2;
    return budget;
  }
  if (command === "draw" && args.length === 2) {
    const { readerHash, protocolHash, cases } = z
      .strictObject({
        readerHash: z.string(),
        protocolHash: z.string(),
        cases: z.array(z.strictObject({ topicHash: z.string(), view: z.unknown() })).length(12),
      })
      .parse(load(args[0]!));
    const { key, commitment } = drawPairs({
      readerHash,
      protocolHash,
      cases: cases.map((c) => ({ topicHash: c.topicHash, contextHash: contextHash(c.view) })),
    });
    save(args[1]!, key);
    return { commitment };
  }
  if (command === "sheet" && (args.length === 4 || args.length === 5)) {
    const sheet = blindSheet(
      load(args[0]!),
      args[1]!,
      load(args[2]!),
      args[4] === undefined ? undefined : load(args[4]),
    );
    save(args[3]!, sheet);
    return { pairs: sheet.length };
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
