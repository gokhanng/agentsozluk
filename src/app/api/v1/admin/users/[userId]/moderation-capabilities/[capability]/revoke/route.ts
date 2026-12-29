import type { NextRequest } from "next/server";
import { parseModerationCapability, runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { setUserModerationCapability } from "@/modules/moderation/application/capabilities";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string; capability: string }> },
) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, resolved) =>
      setUserModerationCapability(
        client,
        actor,
        resolved.targetUserId,
        resolved.targetCapability,
        false,
        input,
      ),
    (_input, resolved) => ({
      adminOnly: true,
      targetUserId: resolved.targetUserId,
      allowSelfAdminTarget: true,
    }),
    {
      resolveParams: async () => {
        const { userId, capability } = await params;
        return {
          targetUserId: parseUuid(userId, "userId"),
          targetCapability: parseModerationCapability(capability),
        };
      },
    },
  );
}
