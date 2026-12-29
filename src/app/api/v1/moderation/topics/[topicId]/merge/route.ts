import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { mergeTopic } from "@/modules/moderation/application/actions";
import { topicMergeSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ topicId: string }> }) {
  return runModerationAction(
    request,
    topicMergeSchema,
    (client, actor, input, id) => mergeTopic(client, actor, id, input),
    (input, id) => ({
      contentAction: {
        ...(input.sourceReportId ? { sourceReportId: input.sourceReportId } : {}),
        targetType: "TOPIC",
        targetId: id,
        actionType: "TOPIC_MERGED",
      },
    }),
    { resolveParams: async () => parseUuid((await params).topicId, "topicId") },
  );
}
