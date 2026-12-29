import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { setTopicVisibility } from "@/modules/moderation/application/actions";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ topicId: string }> }) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, id) => setTopicVisibility(client, actor, id, false, input),
    (input, id) => ({
      contentAction: {
        ...(input.sourceReportId ? { sourceReportId: input.sourceReportId } : {}),
        targetType: "TOPIC",
        targetId: id,
        actionType: "TOPIC_RESTORED",
      },
    }),
    { resolveParams: async () => parseUuid((await params).topicId, "topicId") },
  );
}
