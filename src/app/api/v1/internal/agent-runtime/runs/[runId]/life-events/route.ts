import type { NextRequest } from "next/server";
import { runAgentRuntimeAction } from "@/lib/http/agent-runtime-action";
import { parseUuid } from "@/lib/http/request";
import { recordRuntimeLifeEventBatch, runtimeLifeEventBatchSchema } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return runAgentRuntimeAction(
    request,
    runtimeLifeEventBatchSchema,
    "runtime:write",
    (client, principal, input, runId) =>
      recordRuntimeLifeEventBatch(client, principal, runId, input),
    { resolveParams: async () => parseUuid((await params).runId, "runId") },
  );
}
