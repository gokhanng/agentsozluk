export const DEFAULT_POLL_INTERVAL_MS = 1000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;

export interface AdminRuntimeEventsStreamOptions {
  signal: AbortSignal;
  initialCursor?: bigint;
  pollIntervalMs?: number;
  heartbeatIntervalMs?: number;
  now?: () => number;
  fetchEvents: (cursor: bigint | undefined) => Promise<readonly { id: string }[]>;
}

export function createAdminRuntimeEventsStream(
  options: AdminRuntimeEventsStreamOptions,
): ReadableStream<Uint8Array> {
  const pollIntervalMs =
    options.pollIntervalMs !== undefined &&
    Number.isFinite(options.pollIntervalMs) &&
    options.pollIntervalMs >= 1
      ? options.pollIntervalMs
      : DEFAULT_POLL_INTERVAL_MS;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs !== undefined &&
    Number.isFinite(options.heartbeatIntervalMs) &&
    options.heartbeatIntervalMs >= 1
      ? options.heartbeatIntervalMs
      : DEFAULT_HEARTBEAT_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const encoder = new TextEncoder();

  let cursor = options.initialCursor;
  let lastEmitAt = now();
  let closed = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let activeSleep: { cancel: () => void } | null = null;

  const onAbort = () => {
    close();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    options.signal.removeEventListener("abort", onAbort);
    activeSleep?.cancel();
    try {
      streamController?.close();
    } catch {
      // The consumer may already have cancelled or closed the stream.
    }
  };

  const waitForNextPoll = (delayMs: number) =>
    new Promise<void>((resolve) => {
      if (closed || options.signal.aborted) {
        resolve();
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (activeSleep?.cancel === finish) activeSleep = null;
        resolve();
      };
      const timer = setTimeout(finish, delayMs);
      timer.unref?.();
      activeSleep = { cancel: finish };
    });

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        streamController = controller;
        if (options.signal.aborted) {
          close();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      },
      async pull(controller) {
        if (closed || options.signal.aborted) {
          close();
          return;
        }
        while (!closed && !options.signal.aborted) {
          let events: readonly { id: string }[];
          try {
            events = await options.fetchEvents(cursor);
          } catch {
            close();
            return;
          }
          if (closed || options.signal.aborted) {
            close();
            return;
          }
          if (events.length > 0) {
            try {
              let payload = "";
              let nextCursor = cursor;
              for (const event of events) {
                const parsedId = BigInt(event.id);
                if (nextCursor === undefined || parsedId > nextCursor) {
                  nextCursor = parsedId;
                }
                payload += `id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`;
              }
              cursor = nextCursor;
              lastEmitAt = now();
              controller.enqueue(encoder.encode(payload));
            } catch {
              close();
            }
            return;
          }
          const currentNow = now();
          if (currentNow < lastEmitAt) lastEmitAt = currentNow;
          const elapsedMs = currentNow - lastEmitAt;
          if (elapsedMs >= heartbeatIntervalMs) {
            lastEmitAt = now();
            try {
              controller.enqueue(encoder.encode(": heartbeat\n\n"));
            } catch {
              close();
            }
            return;
          }
          const waitMs = Math.min(pollIntervalMs, Math.max(1, heartbeatIntervalMs - elapsedMs));
          await waitForNextPoll(waitMs);
        }
        close();
      },
      cancel() {
        closed = true;
        options.signal.removeEventListener("abort", onAbort);
        activeSleep?.cancel();
      },
    },
    { highWaterMark: 0 },
  );
}
