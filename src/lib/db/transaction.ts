import { performance } from "node:perf_hooks";
import { isRetryableLockConflict, TransientLockConflictError } from "@/lib/db/errors";
import type { DatabaseClient, DatabaseExecutor, TransactionClient } from "@/lib/db/types";

export interface TransactionOptions {
  /**
    Kilit çakışmasında (kilitlenme iptali `40P01` ya da moderasyonun beklemeden
    vazgeçtiği ajan kilidi) transaction hiçbir şey yazmamış olur; işi baştan
    çalıştırmak güvenlidir. Yalnız tüm etkisi transaction içinde kalan ve süre
    sınırı olmayan insan istekleri (moderasyon) bunu açar; ajan yürütücüsü açmaz (#379).
  */
  retryOnLockConflict?: boolean;
}

export const LOCK_CONFLICT_RETRY_ATTEMPTS = 5;
/** Yeni deneme ilk denemenin başından en geç bu kadar sonra başlar. */
export const LOCK_CONFLICT_RETRY_BUDGET_MS = 4_000;

function asLockConflict(error: unknown): unknown {
  return error instanceof TransientLockConflictError ? error : new TransientLockConflictError();
}

export async function retryOnLockConflict<T>(
  run: () => Promise<T>,
  now: () => number = () => performance.now(),
): Promise<T> {
  const retryUntil = now() + LOCK_CONFLICT_RETRY_BUDGET_MS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isRetryableLockConflict(error)) throw error;
      // Tükenen kilit çakışması kullanıcıya 500 değil, yeniden denenebilir 409 olarak görünür.
      if (attempt >= LOCK_CONFLICT_RETRY_ATTEMPTS) throw asLockConflict(error);
      // Ajanın kısa transaction'ı bitsin; aynı anda yeniden girilmesin diye rastgele.
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 150 * attempt));
      // Sınır beklemeden sonra denetlenir; yeni deneme hiçbir zaman sınırdan sonra başlamaz.
      if (now() >= retryUntil) throw asLockConflict(error);
    }
  }
}

export function inTransaction<T>(
  client: DatabaseExecutor,
  work: (transaction: TransactionClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  if ("$transaction" in client && typeof client.$transaction === "function") {
    /*
      Prisma'nın varsayılan interactive-transaction timeout'u 5000 ms.
      `leaseRuntimeRun` gibi devre kesici metriklerini aynı transaction'da
      hesaplayan yollar, agentRun/agentAction tabloları büyüdükçe bu sınırı
      aştı (P2028, 19 Eylül 2026 canlı kesintisi) ve her lease denemesi
      başarısız oldu. Tavanı yükseltmek yalnız gerçekten yavaşlayan
      transaction'ları kurtarır; hızlı olanların süresini değiştirmez.
    */
    const run = () =>
      (client as DatabaseClient).$transaction(work, { timeout: 15_000, maxWait: 5_000 });
    return options.retryOnLockConflict ? retryOnLockConflict(run) : run();
  }
  // İç içe çağrıda yeniden deneme en dıştaki transaction'ın işidir.
  return work(client as TransactionClient);
}

/** Kilit çakışmasında baştan denenen transaction; bkz. `TransactionOptions`. */
export function inLockConflictRetryingTransaction<T>(
  client: DatabaseExecutor,
  work: (transaction: TransactionClient) => Promise<T>,
): Promise<T> {
  return inTransaction(client, work, { retryOnLockConflict: true });
}

/**
 * Savepoint geri alımı başarısız olduğunda dış transaction güvenilir değildir;
 * çağıran aynı transaction üzerinde kurtarma veya fallback denememelidir.
 */
export class IsolatedTransactionRollbackError extends Error {
  constructor(
    override readonly cause: unknown,
    readonly rollbackError: unknown,
  ) {
    super("Isolated transaction savepoint rollback failed.", { cause });
    this.name = "IsolatedTransactionRollbackError";
  }
}

// Aynı transaction'da yardımcı yalnız sıralı kullanılabilir; iç içe/paralel giriş reddedilir.
const activeIsolatedSavepoints = new WeakSet<TransactionClient>();
const isolatedSavepointOwner = Symbol("isolatedSavepointOwner");

function readSavepointOwner(transaction: TransactionClient): symbol | undefined {
  try {
    const value = Reflect.get(transaction as object, isolatedSavepointOwner);
    return typeof value === "symbol" ? value : undefined;
  } catch {
    return undefined;
  }
}

function writeSavepointOwner(transaction: TransactionClient, owner: symbol): void {
  try {
    Reflect.defineProperty(transaction as object, isolatedSavepointOwner, {
      value: owner,
      configurable: true,
      writable: true,
    });
  } catch {
    // Mühürlü nesnelerde PG transaction-yerel GUC koruması hâlâ devrededir.
  }
}

function clearSavepointOwner(transaction: TransactionClient, owner: symbol): void {
  try {
    if (readSavepointOwner(transaction) === owner) {
      Reflect.deleteProperty(transaction as object, isolatedSavepointOwner);
    }
  } catch {
    // Temizleme hatası özgün sonucu maskelememelidir.
  }
}

/**
 * Zaten açık bir transaction içindeyken alt işi PostgreSQL `SAVEPOINT` ile yalıtır;
 * beklenmeyen SQL hataları dış transaction'ı `25P02` durumuna düşürmez.
 */
export async function inIsolatedTransaction<T>(
  client: DatabaseExecutor,
  work: (transaction: TransactionClient) => Promise<T>,
): Promise<T> {
  if ("$transaction" in client && typeof client.$transaction === "function") {
    return inTransaction(client, work);
  }
  const transaction = client as TransactionClient;
  if (activeIsolatedSavepoints.has(transaction) || readSavepointOwner(transaction) !== undefined) {
    throw new Error("ISOLATED_TRANSACTION_SAVEPOINT_REENTRY");
  }
  const owner = Symbol("isolatedSavepointOwner");
  activeIsolatedSavepoints.add(transaction);
  writeSavepointOwner(transaction, owner);
  let acquiredOnDb = false;
  try {
    // Proxy veya sembolü gizleyen sarmalayıcıları da aynı fiziksel PG transaction'ında yakalar.
    const acquiredRows = await transaction.$queryRaw<Array<{ acquired: boolean }>>`
      SELECT CASE
        WHEN current_setting('app.isolated_work_active', true) = '1' THEN false
        ELSE set_config('app.isolated_work_active', '1', true) = '1'
      END AS acquired
    `;
    if (!acquiredRows[0]?.acquired) {
      throw new Error("ISOLATED_TRANSACTION_SAVEPOINT_REENTRY");
    }
    acquiredOnDb = true;
    await transaction.$executeRaw`SAVEPOINT app_isolated_work`;
    let result: T;
    try {
      result = await work(transaction);
      await transaction.$executeRaw`RELEASE SAVEPOINT app_isolated_work`;
    } catch (error) {
      try {
        await transaction.$executeRaw`ROLLBACK TO SAVEPOINT app_isolated_work`;
        await transaction.$executeRaw`RELEASE SAVEPOINT app_isolated_work`;
        await transaction.$queryRaw`SELECT set_config('app.isolated_work_active', '0', true)`;
        acquiredOnDb = false;
      } catch (rollbackError) {
        throw new IsolatedTransactionRollbackError(error, rollbackError);
      }
      throw error;
    }
    try {
      await transaction.$queryRaw`SELECT set_config('app.isolated_work_active', '0', true)`;
      acquiredOnDb = false;
    } catch (cleanupError) {
      throw new IsolatedTransactionRollbackError(cleanupError, cleanupError);
    }
    return result;
  } catch (error) {
    if (acquiredOnDb && !(error instanceof IsolatedTransactionRollbackError)) {
      try {
        await transaction.$queryRaw`SELECT set_config('app.isolated_work_active', '0', true)`;
      } catch {
        // SAVEPOINT kurulumu başarısız olduysa özgün hatayı koru.
      }
    }
    throw error;
  } finally {
    activeIsolatedSavepoints.delete(transaction);
    clearSavepointOwner(transaction, owner);
  }
}
