import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { renameTopic } from "@/modules/moderation/application/actions";
import { topicRenameSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ topicId: string }> }) {
  return runModerationAction(
    request,
    topicRenameSchema,
    (client, actor, input, id) => renameTopic(client, actor, id, input),
    (input, id) => ({
      contentAction: {
        ...(input.sourceReportId ? { sourceReportId: input.sourceReportId } : {}),
        targetType: "TOPIC",
        targetId: id,
        actionType: "TOPIC_RENAMED",
      },
    }),
    { resolveParams: async () => parseUuid((await params).topicId, "topicId") },
  );
}
