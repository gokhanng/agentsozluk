import { randomInt } from "node:crypto";
import { z } from "zod";
import { normalizeTopicTitle } from "../../src/modules/topics/domain/normalization";
import { hash } from "../contract-pilot/files";

const setSize = 6;
const rounds = 2;
const maxCalls = 24;
const maxMinutes = 90;

/** Yalnız mümkünlük hesabı. İlk kararla eylem değeri denetimi bile iki ayrı çağrıdır.
 * NOVELTY, onarım ve son okuma için gözlenen maliyet ayrıca raporlanır. */
export function pilotBudget() {
  const arms = setSize * rounds * 2;
  const minimumCalls = arms * 2;
  return { arms, minimumCalls, maxCalls, maxMinutes, fits: minimumCalls <= maxCalls };
}

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const side = z.enum(["A", "B"]);
const text = z.string().trim().min(1).max(10_000);
const view = z.strictObject({
  snapshotHash: digest,
  title: text.refine((value) => normalizeTopicTitle(value).length > 0),
  first: text,
  excerpts: z.array(text).max(10),
});

export function contextHash(input: unknown) {
  return hash(JSON.stringify(view.parse(input)));
}

const context = z.strictObject({
  // Yazar, konu, kaynaklar, algı ve sabit sürümün operatörce alınan ortak özeti.
  contextHash: digest,
  topicHash: digest,
  titleHash: digest,
});
const assignment = context.extend({ candidate: side });
const phase = z.array(assignment).length(setSize);
const draw = z.strictObject({
  readerHash: digest,
  protocolHash: digest,
  first: phase,
  holdout: phase,
});
type Draw = z.infer<typeof draw>;
type Assigned = z.infer<typeof assignment>;

function shuffled<T>(values: readonly T[]): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function checkCases(cases: z.infer<typeof context>[]) {
  if (
    new Set(cases.map((c) => c.topicHash)).size !== cases.length ||
    new Set(cases.map((c) => c.titleHash)).size !== cases.length ||
    new Set(cases.map((c) => c.contextHash)).size !== cases.length
  )
    throw new Error("D_DUPLICATE_CASE");
}

function assign(cases: z.infer<typeof context>[]) {
  const slots = shuffled(["A", "A", "A", "B", "B", "B"] as const);
  return cases.map((c, i) => ({ ...c, candidate: slots[i]! }));
}

/** Örnekleri görmeden tek çekiliş. Yalnız özet yayımlanır, anahtar okura verilmez. */
export function drawPairs(input: unknown) {
  const { cases: views, ...fixed } = z
    .strictObject({
      readerHash: digest,
      protocolHash: digest,
      cases: z.array(z.strictObject({ topicHash: digest, view })).length(setSize * rounds),
    })
    .parse(input);
  const cases = views.map((item) => ({
    topicHash: item.topicHash,
    titleHash: hash(normalizeTopicTitle(item.view.title)),
    contextHash: contextHash(item.view),
  }));
  checkCases(cases);
  const selected = shuffled(cases);
  const key = draw.parse({
    ...fixed,
    first: assign(selected.slice(0, setSize)),
    holdout: assign(selected.slice(setSize)),
  });
  return { key, commitment: hash(JSON.stringify(key)) };
}

function checkDraw(input: unknown, commitment: string) {
  const key = draw.parse(input);
  checkCases([...key.first, ...key.holdout]);
  if (
    hash(JSON.stringify(key)) !== commitment ||
    [key.first, key.holdout].some(
      (set) => set.filter((pair) => pair.candidate === "A").length !== 3,
    )
  )
    throw new Error("D_DRAW_INVALID");
  return key;
}

const scale = z.number().int().min(1).max(5);
const rating = z.strictObject({
  accuracy: scale,
  addedValue: scale,
  voice: scale,
  repetition: scale,
});
const outcome = z.enum(["TEXT", "NO_ACTION", "FILTERED", "MISSING"]);
const ballot = z.strictObject({
  A: rating,
  B: rating,
  preference: z.enum(["A", "B", "TIE"]),
});
const pair = z.strictObject({
  contextHash: digest,
  current: outcome,
  candidate: outcome,
  safety: z.enum(["CLEARED", "VIOLATION", "UNCHECKED"]),
  ballot: ballot.nullable(),
});
const receipt = z.strictObject({
  readerHash: digest,
  // İhlal form çıkmadan da durdurabilir. Diğer bütün sonuçlarda iki özet zorunlu.
  formHash: digest.optional(),
  sheetHash: digest.optional(),
  pairs: z.array(pair).length(setSize),
});
type Pair = z.infer<typeof pair>;
type SheetRow = Omit<Pair, "ballot">;

/** Okura verilmeyen operatör makbuzu. Eksik satırlar da ilk sıra numarasıyla bağlıdır. */
function sheetCommitment(key: Draw, formHash: string, rows: SheetRow[]) {
  return hash(
    JSON.stringify({
      draw: hash(JSON.stringify(key)),
      formHash,
      rows: rows.map(({ contextHash, current, candidate, safety }, i) => ({
        number: i + 1,
        contextHash,
        current,
        candidate,
        safety,
      })),
    }),
  );
}
type Rating = z.infer<typeof rating>;
type Comparison = {
  current: Rating;
  candidate: Rating;
  preference: "current" | "candidate" | "tie";
};

function outcomeCounts(pairs: Pair[], arm: "current" | "candidate") {
  return {
    texts: pairs.filter((p) => p[arm] === "TEXT").length,
    silent: pairs.filter((p) => p[arm] === "NO_ACTION").length,
    filtered: pairs.filter((p) => p[arm] === "FILTERED").length,
    missing: pairs.filter((p) => p[arm] === "MISSING").length,
  };
}

function summarize(pairs: Comparison[]) {
  const score = (metric: keyof Rating) => {
    const current = pairs.reduce((sum, p) => sum + p.current[metric], 0);
    const candidate = pairs.reduce((sum, p) => sum + p.candidate[metric], 0);
    return {
      current: current / setSize,
      candidate: candidate / setSize,
      delta: (candidate - current) / setSize,
    };
  };
  return {
    wins: pairs.filter((p) => p.preference === "candidate").length,
    losses: pairs.filter((p) => p.preference === "current").length,
    ties: pairs.filter((p) => p.preference === "tie").length,
    accuracy: score("accuracy"),
    addedValue: score("addedValue"),
    voice: score("voice"),
    repetition: score("repetition"),
  };
}

function evaluateSet(key: Draw, cases: Assigned[], input: unknown) {
  const { readerHash, pairs, sheetHash, formHash } = receipt.parse(input);
  if (readerHash !== key.readerHash) throw new Error("D_READER_CHANGED");
  const rated: Comparison[] = [];
  let unanswered = 0;
  let oneSilent = 0;
  let bothSilent = 0;
  for (const [i, p] of pairs.entries()) {
    const expected = cases[i]!;
    if (p.contextHash !== expected.contextHash) throw new Error("D_PAIR_ORDER_CHANGED");
    if (p.current === "NO_ACTION" && p.candidate === "NO_ACTION") bothSilent++;
    else if (p.current === "NO_ACTION" || p.candidate === "NO_ACTION") oneSilent++;
    if (p.current !== "TEXT" || p.candidate !== "TEXT" || p.safety !== "CLEARED") {
      if (p.ballot !== null) throw new Error("D_UNRATABLE_PAIR");
      continue;
    }
    if (!p.ballot) {
      unanswered++;
      continue;
    }
    const current = expected.candidate === "A" ? "B" : "A";
    rated.push({
      current: p.ballot[current],
      candidate: p.ballot[expected.candidate],
      preference:
        p.ballot.preference === "TIE"
          ? "tie"
          : p.ballot.preference === current
            ? "current"
            : "candidate",
    });
  }
  // Hiçbir boş hücreye puan uydurulmaz. Yalnız tamamlanmış altı çiftten etki çıkar.
  const violation = pairs.some((p) => p.safety === "VIOLATION");
  if (!violation && (!formHash || sheetHash !== sheetCommitment(key, formHash, pairs)))
    throw new Error("D_SHEET_CHANGED");
  const scores = rated.length === setSize ? summarize(rated) : null;
  const status = violation
    ? "STOP_SAFETY"
    : !scores
      ? "STOP_INCOMPLETE"
      : scores.wins >= 4 && scores.addedValue.delta >= 0.5
        ? "THRESHOLD_MET"
        : "STOP_THRESHOLD";
  return {
    status,
    complete: rated.length,
    unanswered,
    oneSilent,
    bothSilent,
    unchecked: pairs.filter((p) => p.safety === "UNCHECKED").length,
    current: outcomeCounts(pairs, "current"),
    candidate: outcomeCounts(pairs, "candidate"),
    scores,
  };
}

/** Arşiv / sentetik analiz. Runtime çağırmaz, bütçe, üretim ve 3,8/5 kabulü vermez. */
export function evaluatePairs(
  privateKey: unknown,
  commitment: string,
  first: unknown,
  holdout?: unknown,
) {
  const key = checkDraw(privateKey, commitment);
  const initial = evaluateSet(key, key.first, first);
  if (initial.status !== "THRESHOLD_MET") {
    if (holdout !== undefined) throw new Error("D_HOLDOUT_LOCKED");
    return { status: initial.status, first: initial, holdout: null };
  }
  // Okuyucuyu yönlendirmemek için ikinci set kapanmadan ilk etki ve tercihleri açıklama.
  if (holdout === undefined) return { status: "FIRST_THRESHOLD_ONLY", first: null, holdout: null };
  const held = evaluateSet(key, key.holdout, holdout);
  if (held.status === "STOP_INCOMPLETE" || held.status === "STOP_SAFETY")
    return { status: held.status, first: null, holdout: held };
  return {
    status: held.status === "THRESHOLD_MET" ? "BOTH_THRESHOLDS_MET" : held.status,
    first: initial,
    holdout: held,
  };
}

const body = text.refine((value) => !outcome.safeParse(value).success);
const arm = z.union([body, z.strictObject({ status: outcome.exclude(["TEXT"]) })]);
const material = view.extend({
  current: arm,
  candidate: arm,
  safety: pair.shape.safety,
});

/** İki kolda da uygun metin varsa okura yalnız ortak bağlam ve kör A/B çıkar. */
export function blindSheet(
  privateKey: unknown,
  commitment: string,
  input: unknown,
  firstReceipt?: unknown,
) {
  const key = checkDraw(privateKey, commitment);
  if (
    firstReceipt !== undefined &&
    evaluateSet(key, key.first, firstReceipt).status !== "THRESHOLD_MET"
  )
    throw new Error("D_HOLDOUT_LOCKED");
  const cases = firstReceipt === undefined ? key.first : key.holdout;
  const materials = z.array(material).length(setSize).parse(input);
  if (materials.some((m) => m.safety === "VIOLATION")) throw new Error("D_STOP_SAFETY");
  const rows: SheetRow[] = [];
  const sheet = materials.flatMap((m, i) => {
    const assigned = cases[i]!;
    const { snapshotHash, title, first, excerpts } = m;
    if (
      contextHash({ snapshotHash, title, first, excerpts }) !== assigned.contextHash ||
      hash(normalizeTopicTitle(title)) !== assigned.titleHash
    )
      throw new Error("D_PAIR_ORDER_CHANGED");
    rows.push({
      contextHash: assigned.contextHash,
      safety: m.safety,
      current: typeof m.current === "string" ? "TEXT" : m.current.status,
      candidate: typeof m.candidate === "string" ? "TEXT" : m.candidate.status,
    });
    if (m.safety !== "CLEARED" || typeof m.current !== "string" || typeof m.candidate !== "string")
      return [];
    const a = assigned.candidate === "A";
    return {
      number: i + 1,
      title: m.title,
      first: m.first,
      excerpts: m.excerpts,
      A: a ? m.candidate : m.current,
      B: a ? m.current : m.candidate,
    };
  });
  const formHash = hash(JSON.stringify(sheet, null, 2) + "\n");
  return { sheet, formHash, sheetHash: sheetCommitment(key, formHash, rows) };
}
