import type { NextRequest } from "next/server";
import { runAgentRuntimeAction } from "@/lib/http/agent-runtime-action";
import { parseUuid } from "@/lib/http/request";
import { recordRuntimeDecisionBatch, runtimeDecisionBatchSchema } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return runAgentRuntimeAction(
    request,
    runtimeDecisionBatchSchema,
    "runtime:write",
    (client, principal, input, runId) =>
      recordRuntimeDecisionBatch(client, principal, runId, input),
    { resolveParams: async () => parseUuid((await params).runId, "runId") },
  );
}
