import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { setCanonicalSeedEntrySuppression } from "@/modules/moderation";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, id) => setCanonicalSeedEntrySuppression(client, actor, id, false, input),
    { adminOnly: true },
    { resolveParams: async () => parseUuid((await params).entryId, "entryId") },
  );
}
