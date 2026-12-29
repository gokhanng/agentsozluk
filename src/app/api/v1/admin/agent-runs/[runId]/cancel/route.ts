import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { agentRunCommandSchema, cancelAgentRun } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return runAgentAdminAction(
    request,
    agentRunCommandSchema,
    (client, actor, input, runId) => cancelAgentRun(client, actor, runId, input),
    { resolveParams: async () => parseUuid((await params).runId, "runId") },
  );
}
