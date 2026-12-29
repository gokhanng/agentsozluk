import { describe, expect, it, vi } from "vitest";
import { IsolatedTransactionRollbackError, inIsolatedTransaction } from "@/lib/db/transaction";
import type { TransactionClient } from "@/lib/db/types";

function sqlFromCall(strings: TemplateStringsArray | { strings: readonly string[] }) {
  return "strings" in strings ? strings.strings.join("") : strings.join("");
}

function createFakeTransaction(options?: {
  onExecuteSql?: (sql: string) => Promise<void> | void;
  onQuerySql?: (sql: string) => Promise<void> | void;
}): {
  tx: TransactionClient;
  commands: string[];
  state: { guc: string | null };
  createSymbolHidingWrapper: () => TransactionClient;
} {
  const commands: string[] = [];
  const state: { guc: string | null } = { guc: null };
  const executeRaw = vi.fn(
    async (strings: TemplateStringsArray | { strings: readonly string[] }) => {
      const sql = sqlFromCall(strings).replaceAll(/\s+/gu, " ").trim();
      commands.push(sql);
      await options?.onExecuteSql?.(sql);
      return 0;
    },
  );
  const queryRaw = vi.fn(async (strings: TemplateStringsArray | { strings: readonly string[] }) => {
    const sql = sqlFromCall(strings).replaceAll(/\s+/gu, " ").trim();
    await options?.onQuerySql?.(sql);
    if (sql.includes("current_setting('app.isolated_work_active', true)")) {
      if (state.guc === "1") {
        commands.push("GUC_ACQUIRE:false");
        return [{ acquired: false }];
      }
      state.guc = "1";
      commands.push("GUC_ACQUIRE:true");
      return [{ acquired: true }];
    }
    if (sql.includes("set_config('app.isolated_work_active', '0', true)")) {
      state.guc = "0";
      commands.push("GUC_RESET");
      return [{ set_config: "0" }];
    }
    throw new Error(`Unexpected query: ${sql}`);
  });
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
  } as unknown as TransactionClient;
  const createSymbolHidingWrapper = () =>
    ({
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
    }) as unknown as TransactionClient;
  return { tx, commands, state, createSymbolHidingWrapper };
}

describe("inIsolatedTransaction", () => {
  it("allows sequential reuse on the same transaction", async () => {
    const { tx, commands, state } = createFakeTransaction();

    await expect(inIsolatedTransaction(tx, async () => "first")).resolves.toBe("first");
    await expect(inIsolatedTransaction(tx, async () => "second")).resolves.toBe("second");

    expect(state.guc).toBe("0");
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
      "GUC_RESET",
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
      "GUC_RESET",
    ]);
  });

  it("rejects overlapping direct re-entry without rolling back the active savepoint", async () => {
    const { tx, commands, state } = createFakeTransaction();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });

    const first = inIsolatedTransaction(tx, async () => {
      firstEntered();
      await firstGate;
      return "ok";
    });
    await entered;

    await expect(inIsolatedTransaction(tx, async () => "overlapping")).rejects.toThrow(
      "ISOLATED_TRANSACTION_SAVEPOINT_REENTRY",
    );
    expect(state.guc).toBe("1");
    expect(commands).toEqual(["GUC_ACQUIRE:true", "SAVEPOINT app_isolated_work"]);

    releaseFirst();
    await expect(first).resolves.toBe("ok");
    expect(state.guc).toBe("0");
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
      "GUC_RESET",
    ]);
  });

  it("rejects overlapping re-entry through a Proxy and allows sequential reuse after completion", async () => {
    const { tx, commands, state } = createFakeTransaction();
    const proxy = new Proxy(tx, {});
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });

    const first = inIsolatedTransaction(tx, async () => {
      firstEntered();
      await firstGate;
      return "primary";
    });
    await entered;

    await expect(inIsolatedTransaction(proxy, async () => "via-proxy")).rejects.toThrow(
      "ISOLATED_TRANSACTION_SAVEPOINT_REENTRY",
    );
    expect(state.guc).toBe("1");
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "GUC_ACQUIRE:false",
    ]);

    releaseFirst();
    await expect(first).resolves.toBe("primary");
    await expect(inIsolatedTransaction(proxy, async () => "proxy-after")).resolves.toBe(
      "proxy-after",
    );
    expect(state.guc).toBe("0");
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "GUC_ACQUIRE:false",
      "RELEASE SAVEPOINT app_isolated_work",
      "GUC_RESET",
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
      "GUC_RESET",
    ]);
  });

  it("allows two independent transactions to run concurrently without blocking each other", async () => {
    const firstTx = createFakeTransaction();
    const secondTx = createFakeTransaction();
    let entered = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const markEntered = () => {
      entered += 1;
      if (entered === 2) releaseBarrier();
    };

    const results = await Promise.all([
      inIsolatedTransaction(firstTx.tx, async () => {
        markEntered();
        await barrier;
        return "first";
      }),
      inIsolatedTransaction(secondTx.tx, async () => {
        markEntered();
        await barrier;
        return "second";
      }),
    ]);

    expect(results).toEqual(["first", "second"]);
    expect(firstTx.state.guc).toBe("0");
    expect(secondTx.state.guc).toBe("0");
  });

  it("rejects overlapping re-entry through a symbol-hiding wrapper via the DB GUC guard", async () => {
    const { tx, commands, state, createSymbolHidingWrapper } = createFakeTransaction();
    const wrapper = createSymbolHidingWrapper();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });

    const first = inIsolatedTransaction(tx, async () => {
      firstEntered();
      await firstGate;
      return "primary";
    });
    await entered;

    await expect(inIsolatedTransaction(wrapper, async () => "via-wrapper")).rejects.toThrow(
      "ISOLATED_TRANSACTION_SAVEPOINT_REENTRY",
    );
    expect(state.guc).toBe("1");
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "GUC_ACQUIRE:false",
    ]);

    releaseFirst();
    await expect(first).resolves.toBe("primary");
    expect(state.guc).toBe("0");
    await expect(inIsolatedTransaction(wrapper, async () => "wrapper-after")).resolves.toBe(
      "wrapper-after",
    );
    expect(state.guc).toBe("0");
  });

  it("wraps rollback failures with both cause and rollbackError and clears JS guards", async () => {
    const originalError = new Error("original sql abort");
    const rollbackFailure = new Error("rollback failed: transaction closed");
    const { tx, commands, state } = createFakeTransaction({
      onExecuteSql: async (sql) => {
        if (sql === "ROLLBACK TO SAVEPOINT app_isolated_work") throw rollbackFailure;
      },
    });

    let caught: unknown;
    try {
      await inIsolatedTransaction(tx, async () => {
        throw originalError;
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(IsolatedTransactionRollbackError);
    const wrapped = caught as IsolatedTransactionRollbackError;
    expect(wrapped.cause).toBe(originalError);
    expect(wrapped.rollbackError).toBe(rollbackFailure);
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "ROLLBACK TO SAVEPOINT app_isolated_work",
    ]);

    // Simulate outer transaction reset to prove WeakSet was cleared in finally.
    state.guc = "0";
    let secondCaught: unknown;
    try {
      await inIsolatedTransaction(tx, async () => {
        throw originalError;
      });
    } catch (error) {
      secondCaught = error;
    }
    expect(secondCaught).toBeInstanceOf(IsolatedTransactionRollbackError);
  });

  it("wraps post-RELEASE GUC reset failure without rolling back the released savepoint", async () => {
    const resetFailure = new Error("connection lost during GUC reset");
    const { tx, commands } = createFakeTransaction({
      onQuerySql: async (sql) => {
        if (sql.includes("set_config('app.isolated_work_active', '0', true)")) throw resetFailure;
      },
    });

    let caught: unknown;
    try {
      await inIsolatedTransaction(tx, async () => "committed-work");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(IsolatedTransactionRollbackError);
    const wrapped = caught as IsolatedTransactionRollbackError;
    expect(wrapped.cause).toBe(resetFailure);
    expect(wrapped.rollbackError).toBe(resetFailure);
    expect(commands).toEqual([
      "GUC_ACQUIRE:true",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
    ]);
  });
});
