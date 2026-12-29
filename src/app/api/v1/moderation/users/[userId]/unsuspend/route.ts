import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { setUserSuspension } from "@/modules/moderation/application/actions";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, targetUserId) =>
      setUserSuspension(client, actor, targetUserId, false, input),
    (_input, targetUserId) => ({ targetUserId }),
    { resolveParams: async () => parseUuid((await params).userId, "userId") },
  );
}
