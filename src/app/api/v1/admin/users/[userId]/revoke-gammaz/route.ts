import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { setUserModerationCapability } from "@/modules/moderation/application/capabilities";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, targetUserId) =>
      setUserModerationCapability(client, actor, targetUserId, "GAMMAZ", false, input),
    (_input, targetUserId) => ({
      adminOnly: true,
      targetUserId,
      allowSelfAdminTarget: true,
    }),
    { resolveParams: async () => parseUuid((await params).userId, "userId") },
  );
}
