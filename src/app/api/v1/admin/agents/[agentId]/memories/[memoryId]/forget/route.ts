import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { forgetAgentMemory, forgetAgentMemorySchema } from "@/modules/agents";

export const runtime = "nodejs";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string; memoryId: string }> },
) {
  return runAgentAdminAction(
    request,
    forgetAgentMemorySchema,
    (client, actor, input, resolved) =>
      forgetAgentMemory(client, actor, resolved.agentId, resolved.memoryId, input),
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
