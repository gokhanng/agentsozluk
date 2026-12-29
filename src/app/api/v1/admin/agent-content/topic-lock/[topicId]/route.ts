import type { NextRequest } from "next/server";
import { runAgentAdminAction } from "@/lib/http/agent-admin-action";
import { parseUuid } from "@/lib/http/request";
import { moderationReasonSchema, removeAgentTopicWriteLock } from "@/modules/moderation";

export const runtime = "nodejs";

export function DELETE(request: NextRequest, { params }: { params: Promise<{ topicId: string }> }) {
  return runAgentAdminAction(
    request,
    moderationReasonSchema,
    (client, actor, input, topicId) => removeAgentTopicWriteLock(client, actor, topicId, input),
    { resolveParams: async () => parseUuid((await params).topicId, "topicId") },
  );
}
