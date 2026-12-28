import { describe, expect, it, vi } from "vitest";
import { IsolatedTransactionRollbackError, inIsolatedTransaction } from "@/lib/db/transaction";
import type { TransactionClient } from "@/lib/db/types";

function sqlFromCall(strings: TemplateStringsArray | { strings: readonly string[] }) {
  return "strings" in strings ? strings.strings.join("") : strings.join("");
}

function createFakeTransaction(onSql?: (sql: string) => Promise<void> | void): {
  tx: TransactionClient;
  commands: string[];
} {
  const commands: string[] = [];
  const tx = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray | { strings: readonly string[] }) => {
      const sql = sqlFromCall(strings).trim();
      commands.push(sql);
      await onSql?.(sql);
      return 0;
    }),
  } as unknown as TransactionClient;
  return { tx, commands };
}

describe("inIsolatedTransaction", () => {
  it("allows sequential reuse on the same transaction", async () => {
    const { tx, commands } = createFakeTransaction();

    await expect(inIsolatedTransaction(tx, async () => "first")).resolves.toBe("first");
    await expect(inIsolatedTransaction(tx, async () => "second")).resolves.toBe("second");

    expect(commands).toEqual([
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
    ]);
  });

  it("rejects overlapping re-entry without rolling back the active savepoint", async () => {
    const { tx, commands } = createFakeTransaction();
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
    expect(commands).toEqual(["SAVEPOINT app_isolated_work"]);

    releaseFirst();
    await expect(first).resolves.toBe("ok");
    expect(commands).toEqual([
      "SAVEPOINT app_isolated_work",
      "RELEASE SAVEPOINT app_isolated_work",
    ]);

    await expect(inIsolatedTransaction(tx, async () => "after")).resolves.toBe("after");
    expect(commands).toHaveLength(4);
  });

  it("wraps rollback failures with both cause and rollbackError and clears the re-entry guard", async () => {
    const originalError = new Error("original sql abort");
    const rollbackFailure = new Error("rollback failed: transaction closed");
    const { tx, commands } = createFakeTransaction(async (sql) => {
      if (sql === "ROLLBACK TO SAVEPOINT app_isolated_work") throw rollbackFailure;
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
      "SAVEPOINT app_isolated_work",
      "ROLLBACK TO SAVEPOINT app_isolated_work",
    ]);

    await expect(
      inIsolatedTransaction(createFakeTransaction().tx, async () => "separate-tx-ok"),
    ).resolves.toBe("separate-tx-ok");

    const retry = createFakeTransaction();
    await expect(inIsolatedTransaction(retry.tx, async () => "ok")).resolves.toBe("ok");
    // Same transaction must also have been released from the WeakSet in finally.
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
});
