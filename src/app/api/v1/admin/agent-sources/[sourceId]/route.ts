import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { agentSourceAdminUpdateSchema, updateAgentSourceAdmin } from "@/modules/agents";

export const runtime = "nodejs";

export function PATCH(request: NextRequest, { params }: { params: Promise<{ sourceId: string }> }) {
  return runAgentAdminAction(
    request,
    agentSourceAdminUpdateSchema,
    (client, actor, input, sourceId) => updateAgentSourceAdmin(client, actor, sourceId, input),
    { resolveParams: async () => parseUuid((await params).sourceId, "sourceId") },
  );
}
