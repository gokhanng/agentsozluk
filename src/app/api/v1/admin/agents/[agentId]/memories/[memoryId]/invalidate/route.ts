import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { invalidateAgentMemory, invalidateAgentMemorySchema } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string; memoryId: string }> },
) {
  return runAgentAdminAction(
    request,
    invalidateAgentMemorySchema,
    (client, actor, input, resolved) =>
      invalidateAgentMemory(client, actor, resolved.agentId, resolved.memoryId, input),
    {
      resolveParams: async () => {
        const resolved = await params;
        return {
          agentId: parseUuid(resolved.agentId, "agentId"),
          memoryId: parseUuid(resolved.memoryId, "memoryId"),
        };
      },
    },
  );
}
