import type { NextRequest } from "next/server";
import { runEntryReviewDecisionAction } from "@/lib/http/entry-review-action";
import { parseUuid } from "@/lib/http/request";
import { decideEntryRevival } from "@/modules/moderation/application/trash-appeal";
import { entryReviewDecisionSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  return runEntryReviewDecisionAction(
    request,
    async () => ({ requestId: parseUuid((await params).requestId, "requestId") }),
    entryReviewDecisionSchema,
    (client, actor, input, target) =>
      decideEntryRevival(client, actor, target.requestId, "REJECTED", input),
  );
}
