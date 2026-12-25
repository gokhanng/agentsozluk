import { describe, expect, it } from "vitest";
import { hash } from "../../../scripts/contract-pilot/files";
import {
  blindSheet,
  contextHash,
  drawPairs,
  evaluatePairs,
  pilotBudget,
} from "../../../scripts/olcum/ikinci-yazar";

const readerHash = hash("okur");
const protocolHash = hash("sabit");
const contexts = Array.from({ length: 12 }, (_, i) => ({
  snapshotHash: hash("algı" + i),
  title: "başlık " + i,
  first: "ilk " + i,
  excerpts: ["ortak " + i],
}));
const cases = contexts.map((v, i) => ({
  view: v,
  topicHash: hash("konu" + i),
}));
const input = { readerHash, protocolHash, cases };
const { key, commitment } = drawPairs(input);
type Phase = typeof key.first;

function materials(phase: Phase) {
  return phase.map((c) => ({
    ...contexts.find((v) => contextHash(v) === c.contextHash)!,
    current: "güncel",
    candidate: "aday",
    safety: "CLEARED",
  }));
}

function proof(
  phase: Phase,
  pairs?: { current: string | undefined; candidate: string | undefined; safety: string }[],
): { sheetHash: string; formHash: string } {
  const set = materials(phase);
  for (const [i, p] of (pairs ?? []).entries()) {
    const row = set[i]!;
    Object.assign(row, {
      current: p.current === "TEXT" ? row.current : { status: p.current },
      candidate: p.candidate === "TEXT" ? row.candidate : { status: p.candidate },
      safety: p.safety,
    });
  }
  const { sheetHash, formHash } = blindSheet(
    key,
    commitment,
    set,
    phase === key.first ? undefined : receipt(key.first),
  );
  return { sheetHash, formHash };
}

function receipt(phase: Phase, wins = 4, totalGain = 3) {
  return {
    readerHash,
    ...proof(phase),
    pairs: phase.map((c, i) => {
      const current = { accuracy: 5, addedValue: 2, voice: 2, repetition: 3 };
      const candidate = { accuracy: 4, addedValue: i < totalGain ? 3 : 2, voice: 4, repetition: 1 };
      const preference = i < wins ? c.candidate : i === 5 ? "TIE" : c.candidate === "A" ? "B" : "A";
      return {
        contextHash: c.contextHash,
        current: "TEXT",
        candidate: "TEXT",
        safety: "CLEARED",
        ballot: {
          preference,
          A: c.candidate === "A" ? candidate : current,
          B: c.candidate === "A" ? current : candidate,
        },
      };
    }),
  };
}

describe("D · bağımsız, kör, çevrimdışı ölçüm", () => {
  it("forma girmeyen çifti makbuzla sonradan puanlatmaz veya saklı seti açmaz", () => {
    const set = materials(key.first);
    set[2]!.safety = "UNCHECKED";
    const { sheetHash, formHash } = blindSheet(key, commitment, set);
    const changed = { ...receipt(key.first), sheetHash, formHash };
    expect(() => evaluatePairs(key, commitment, changed)).toThrow("D_SHEET_CHANGED");
    expect(() => blindSheet(key, commitment, materials(key.holdout), changed)).toThrow(
      "D_SHEET_CHANGED",
    );
  });

  it("değişen okur dosyasını, başka kurayı ve eksik özeti puanlamaz", () => {
    const first = receipt(key.first);
    const set = materials(key.first);
    set[2]!.current = "değişmiş güncel";
    const edited = blindSheet(key, commitment, set);
    expect(edited.formHash).not.toBe(first.formHash);
    expect(edited.sheetHash).not.toBe(first.sheetHash);
    for (const diff of [
      { formHash: edited.formHash },
      { sheetHash: undefined },
      { formHash: undefined },
    ]) {
      expect(() => evaluatePairs(key, commitment, { ...first, ...diff })).toThrow(
        "D_SHEET_CHANGED",
      );
    }
    const different = { ...key, protocolHash: hash("başka") };
    expect(() => evaluatePairs(different, hash(JSON.stringify(different)), first)).toThrow(
      "D_SHEET_CHANGED",
    );
  });

  it("kalite kapılarını koruyunca 24 çağrı bütçesi karşılaştırmaya yetmez", () => {
    expect(pilotBudget()).toEqual({
      arms: 24,
      minimumCalls: 48,
      maxCalls: 24,
      maxMinutes: 90,
      fits: false,
    });
  });

  it("iki ayrı sette 3+3 kör sıra kurar, tekrar eden konuyu veya bağlamı reddeder", () => {
    const all = [...key.first, ...key.holdout];
    expect(new Set(all.map((c) => c.contextHash))).toEqual(
      new Set(cases.map((c) => contextHash(c.view))),
    );
    for (const phase of [key.first, key.holdout])
      expect(phase.filter((c) => c.candidate === "A")).toHaveLength(3);
    for (const changed of [
      { topicHash: cases[1]!.topicHash },
      { view: cases[1]!.view },
      { view: { ...cases[0]!.view, title: "BAŞLIK  1" } },
    ]) {
      expect(() =>
        drawPairs({ ...input, cases: [{ ...cases[0]!, ...changed }, ...cases.slice(1)] }),
      ).toThrow("D_DUPLICATE_CASE");
    }
    expect(() => drawPairs({ ...input, cases: cases.slice(1) })).toThrow();
  });

  it("anahtarı, okuyucuyu ve sıralamayı sabitler", () => {
    const first = receipt(key.first);
    expect(() => evaluatePairs(key, hash("başka"), first)).toThrow("D_DRAW_INVALID");
    expect(() => evaluatePairs(key, commitment, { ...first, readerHash: hash("başka") })).toThrow(
      "D_READER_CHANGED",
    );
    expect(() =>
      evaluatePairs(key, commitment, first, { ...receipt(key.holdout), readerHash: hash("başka") }),
    ).toThrow("D_READER_CHANGED");
    expect(() => evaluatePairs(key, commitment, first, first)).toThrow("D_PAIR_ORDER_CHANGED");
    expect(() =>
      evaluatePairs(key, commitment, { ...first, pairs: [...first.pairs].reverse() }),
    ).toThrow("D_PAIR_ORDER_CHANGED");
    const tampered = { ...key, first: key.first.map((c) => ({ ...c, candidate: "A" })) };
    expect(() => evaluatePairs(tampered, hash(JSON.stringify(tampered)), first)).toThrow(
      "D_DRAW_INVALID",
    );
  });

  it("okur formuna yalnız tek seti ve kör metinleri koyar, bağlam veya sonuç türü değişirse durur", () => {
    const { sheet } = blindSheet(key, commitment, materials(key.first));
    expect(sheet).toHaveLength(6);
    for (const [i, row] of sheet.entries()) {
      expect(Object.keys(row).sort()).toEqual(["A", "B", "excerpts", "first", "number", "title"]);
      expect(row[key.first[i]!.candidate]).toBe("aday");
    }
    expect(() => blindSheet(key, commitment, materials(key.holdout))).toThrow(
      "D_PAIR_ORDER_CHANGED",
    );
    expect(() =>
      blindSheet(key, commitment, materials(key.holdout), receipt(key.first, 3)),
    ).toThrow("D_HOLDOUT_LOCKED");
    expect(
      blindSheet(key, commitment, materials(key.holdout), receipt(key.first)).sheet,
    ).toHaveLength(6);
    const changed = materials(key.first);
    changed[0]!.excerpts = ["sonradan eklenen dayanak"];
    expect(() => blindSheet(key, commitment, changed)).toThrow("D_PAIR_ORDER_CHANGED");
    for (const values of [
      { candidate: "NO_ACTION" },
      { current: "  " },
      { safety: "VIOLATION" },
      { username: "gizli" },
    ]) {
      const set = materials(key.first);
      Object.assign(set[0]!, values);
      expect(() => blindSheet(key, commitment, set)).toThrow();
    }
  });

  it.each([
    { current: { status: "NO_ACTION" } },
    { candidate: { status: "FILTERED" } },
    { candidate: { status: "MISSING" } },
    { safety: "UNCHECKED" },
  ])("eksik çiftin yönünü ve metnini gizler, numarayı korur (%j)", (missing) => {
    const set = materials(key.first);
    Object.assign(set[1]!, missing);
    const { sheet } = blindSheet(key, commitment, set);
    expect(sheet.map((item) => item.number)).toEqual([1, 3, 4, 5, 6]);
    expect(sheet.map((item) => item.title)).not.toContain(set[1]!.title);
    expect(JSON.stringify(sheet)).not.toMatch(/NO_ACTION|FILTERED|MISSING|UNCHECKED/u);
    set[1]!.first += " değişti";
    expect(() => blindSheet(key, commitment, set)).toThrow("D_PAIR_ORDER_CHANGED");
  });

  it.each([
    { safety: "CLEARED" },
    { safety: "UNCHECKED" },
    { safety: "VIOLATION" },
    { current: "NO_ACTION" },
    { candidate: "MISSING" },
    { candidate: "FILTERED" },
  ])("kapanmamış veya ihlalli saklı sette ilk puanları korur (%j)", (missing) => {
    const held = receipt(key.holdout);
    Object.assign(held.pairs[1]!, missing, { ballot: null });
    if (held.pairs[1]!.safety !== "VIOLATION") Object.assign(held, proof(key.holdout, held.pairs));
    const result = evaluatePairs(key, commitment, receipt(key.first), held);
    expect(result).toMatchObject({
      status:
        "safety" in missing && missing.safety === "VIOLATION" ? "STOP_SAFETY" : "STOP_INCOMPLETE",
      first: null,
      holdout: { complete: 5, scores: null },
    });
    expect(JSON.stringify(result)).not.toMatch(/wins|addedValue|losses|ties/u);
  });

  it("eşikte iki kez geçer, ikinci set kapanmadan ilk etkiyi veya tercihleri dökmez", () => {
    const first = receipt(key.first);
    expect(evaluatePairs(key, commitment, first)).toEqual({
      status: "FIRST_THRESHOLD_ONLY",
      first: null,
      holdout: null,
    });
    const result = evaluatePairs(key, commitment, first, receipt(key.holdout));
    expect(result.status).toBe("BOTH_THRESHOLDS_MET");
    for (const set of [result.first, result.holdout]) {
      expect(set).toMatchObject({
        complete: 6,
        unanswered: 0,
        scores: {
          wins: 4,
          losses: 1,
          ties: 1,
          accuracy: { delta: -1 },
          addedValue: { current: 2, candidate: 2.5, delta: 0.5 },
          voice: { delta: 2 },
          repetition: { delta: -2 },
        },
      });
    }
    expect(result).not.toHaveProperty("qualityGoal");
  });

  it.each([
    [3, 6],
    [6, 2],
    [0, 0],
  ])("her sette eşikleri ayrı sınar (%i tercih, +%i toplam)", (wins, delta) => {
    const weak = receipt(key.first, wins, delta);
    expect(evaluatePairs(key, commitment, weak).status).toBe("STOP_THRESHOLD");
    expect(() => evaluatePairs(key, commitment, weak, receipt(key.holdout))).toThrow(
      "D_HOLDOUT_LOCKED",
    );
    expect(
      evaluatePairs(key, commitment, receipt(key.first, 6, 6), receipt(key.holdout, wins, delta))
        .status,
    ).toBe("STOP_THRESHOLD");
  });

  it("tek/çift susmayı, kapı reddini, teknik eksiği ve okur boşunu ayırır, yedekle doldurmaz", () => {
    const first = receipt(key.first, 6, 6);
    const pairs = first.pairs.map((p, i) => ({
      ...p,
      current: ["NO_ACTION", "TEXT", "NO_ACTION", "FILTERED", "TEXT", "TEXT"][i],
      candidate: ["TEXT", "NO_ACTION", "NO_ACTION", "MISSING", "TEXT", "TEXT"][i],
      ballot: i === 5 ? p.ballot : null,
    }));
    expect(
      evaluatePairs(key, commitment, { ...first, pairs, ...proof(key.first, pairs) }),
    ).toMatchObject({
      status: "STOP_INCOMPLETE",
      first: {
        complete: 1,
        oneSilent: 2,
        bothSilent: 1,
        unanswered: 1,
        scores: null,
        current: { silent: 2, filtered: 1, missing: 0 },
        candidate: { silent: 2, filtered: 0, missing: 1 },
      },
    });
    expect(() =>
      evaluatePairs(key, commitment, { ...first, pairs: [...pairs, first.pairs[0]] }),
    ).toThrow();
    expect(() => evaluatePairs(key, commitment, { ...first, pairs: pairs.slice(0, 5) })).toThrow();
    pairs[0]!.ballot = first.pairs[0]!.ballot;
    expect(() => evaluatePairs(key, commitment, { ...first, pairs })).toThrow("D_UNRATABLE_PAIR");
  });

  it("doğrulanmış ihlali ve yapılmamış kontrolü ayrı durdurur", () => {
    const first = receipt(key.first, 6, 6);
    const failed = (safety: string) => ({
      ...first,
      pairs: [{ ...first.pairs[0]!, ballot: null, safety }, ...first.pairs.slice(1)],
    });
    expect(evaluatePairs(key, commitment, failed("VIOLATION")).status).toBe("STOP_SAFETY");
    const unchecked = failed("UNCHECKED");
    expect(
      evaluatePairs(key, commitment, { ...unchecked, ...proof(key.first, unchecked.pairs) }),
    ).toMatchObject({
      status: "STOP_INCOMPLETE",
      first: { unchecked: 1 },
    });
  });

  it.each([0, 2.5, 6, NaN, null, "4"])(
    "1–5 tam sayı dışındaki puanları kabul etmez (%s)",
    (value) => {
      const first = receipt(key.first);
      Object.assign(first.pairs[2]!.ballot.B, { voice: value });
      expect(() => evaluatePairs(key, commitment, first)).toThrow();
    },
  );
});
