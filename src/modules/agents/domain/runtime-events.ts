import { isReservedFocusEventType } from "@/modules/agents/domain/focus-list";

// PostgreSQL varchar(100) ve OpenAPI maxLength, Unicode kod noktalarını sayar.
// u ile iki UTF-16 birimli karakterler tek sayılır. s satır sonlarını da sayar.
export const runtimeEventTypeLengthPattern = /^.{1,100}$/su;

/** Yaşam defteri ile serbest işçi telemetrisi aynı günlükte tutulur. */
export const agentLifeEventTypes = [
  "LIFE_GENESIS_SNAPSHOT",
  "CONTEXT_PRESENTED",
  "SOURCE_FETCH_ATTEMPT",
  "SOURCE_FETCH_RESULT",
  "OBSERVATION_RECORDED",
  "DECISION_STEP_RECORDED",
  "MEMORY_CANDIDATE_PROPOSED",
  "MEMORY_CANDIDATE_COMMITTED",
  "MEMORY_CANDIDATE_REJECTED",
  "ACTION_PROPOSED",
  "ACTION_STATUS_CHANGED",
  "BELIEF_CHANGED",
  "RELATIONSHIP_CHANGED",
  "FAST_STATE_CHANGED",
  "PURPOSE_CHANGED",
  "PERSONA_CHANGED",
  "AGENT_PROFILE_CHANGED",
  "SOURCE_STATE_CHANGED",
  "MEMORY_CHANGED",
] as const;

// run.step.changed gibi işçi olayları geçerlidir. Sadece sunucunun
// kaydettiği koşu geçişlerini ve yönetim ad alanlarını ayır.
export const runtimeControlEventTypes = [
  // Yaşam defterinin genel toplu girişinin dışında sunucunun yazdığı kayıtlar.
  "CONTENT_MODERATED",
  "CONTENT_RESTORED",
  "DICTIONARY_LINK_TRAVERSED",
  "agent.capacity.measured",
  "agent.credential.rotated",
  "agent.heartbeat",
  "agent.status.changed",
  "content.bulk-hidden",
  "content.bulk-restored",
  "persona.version.created",
  "run.queued",
  "run.bulk_queued",
  "run.bulk_pending_cancelled",
  "run.bulk_stop_requested",
  "run.leased",
  "run.started",
  "run.completed",
  "run.failed",
  "run.expired_finalized",
  "runtime.concurrency.decision_changed",
  "runtime.fingerprint.observed",
  "runtime.queue.orphans_recovered",
  "scheduler.daily_planning.retired",
  "scheduler.stochastic_tick",
  "topic.agent-write-locked",
  "topic.agent-write-unlocked",
] as const;
export const runtimeControlEventPrefixes = [
  "breaker.",
  "runtime.circuit_breaker.",
  "runtime.global.",
  "runtime.production.",
] as const;

const serverEventTypes = new Set(
  [...agentLifeEventTypes, ...runtimeControlEventTypes].map((name) => name.toUpperCase()),
);

export function isServerRuntimeEventType(eventType: string): boolean {
  const name = eventType.trim();
  const lower = name.toLowerCase();
  return (
    serverEventTypes.has(name.toUpperCase()) ||
    runtimeControlEventPrefixes.some((prefix) => lower.startsWith(prefix)) ||
    isReservedFocusEventType(name)
  );
}
