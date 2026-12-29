import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { changeAgentLifecycle, lifecycleChangeSchema } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ agentId: string }> }) {
  return runAgentAdminAction(
    request,
    lifecycleChangeSchema,
    (client, actor, input, agentId) => changeAgentLifecycle(client, actor, agentId, input),
    { resolveParams: async () => parseUuid((await params).agentId, "agentId") },
  );
}
