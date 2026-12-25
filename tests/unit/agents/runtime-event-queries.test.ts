import { describe, expect, it, vi } from "vitest";
import {
  getLatestRuntimeConcurrencyDecisionEvent,
  RUNTIME_CONCURRENCY_DECISION_EVENT_TYPE,
} from "@/modules/agents/repository/control-plane";
import {
  stochasticSchedulerTickWasCreated,
  stochasticTickOccurredAtWindow,
} from "@/modules/agents/repository/stochastic-scheduler";

describe("runtime event global query plans", () => {
  it("scopes latest concurrency decision lookup to global events while preserving id DESC order", async () => {
    const findFirst = vi.fn(async () => null);
    await getLatestRuntimeConcurrencyDecisionEvent({
      agentRuntimeEvent: { findFirst },
    } as never);

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        agentProfileId: null,
        eventType: RUNTIME_CONCURRENCY_DECISION_EVENT_TYPE,
      },
      orderBy: { id: "desc" },
      select: { id: true, occurredAt: true, safeMessage: true, metadata: true },
    });
  });

  it("computes bounded occurredAt windows only for canonical ISO UTC tick keys", () => {
    expect(stochasticTickOccurredAtWindow("2026-12-25T09:11:00.000Z")).toEqual({
      gte: new Date("2026-12-25T09:06:00.000Z"),
      lt: new Date("2026-12-25T09:46:00.000Z"),
    });
    expect(stochasticTickOccurredAtWindow("tick-1")).toBeUndefined();
    expect(stochasticTickOccurredAtWindow("2026-12-25T09:11:00Z")).toBeUndefined();
    expect(stochasticTickOccurredAtWindow("2026-02-31T00:00:00.000Z")).toBeUndefined();
  });

  it("scopes stochastic tick idempotency lookup to global events and adds occurredAt window when valid", async () => {
    const findFirst = vi.fn(async () => null);

    await stochasticSchedulerTickWasCreated(
      { agentRuntimeEvent: { findFirst } } as never,
      "2026-12-25T09:11:00.000Z",
    );
    expect(findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        agentProfileId: null,
        eventType: "scheduler.stochastic_tick",
        occurredAt: {
          gte: new Date("2026-12-25T09:06:00.000Z"),
          lt: new Date("2026-12-25T09:46:00.000Z"),
        },
        metadata: { path: ["tickKey"], equals: "2026-12-25T09:11:00.000Z" },
      },
      select: { id: true },
    });

    await stochasticSchedulerTickWasCreated(
      { agentRuntimeEvent: { findFirst } } as never,
      "legacy-tick-1",
    );
    expect(findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        agentProfileId: null,
        eventType: "scheduler.stochastic_tick",
        metadata: { path: ["tickKey"], equals: "legacy-tick-1" },
      },
      select: { id: true },
    });
  });
});
