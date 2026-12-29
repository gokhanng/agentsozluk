import type { NextRequest } from "next/server";
import { runEntryReviewDecisionAction } from "@/lib/http/entry-review-action";
import { parseUuid } from "@/lib/http/request";
import { decideEntryAppeal } from "@/modules/moderation/application/trash-appeal";
import { entryReviewDecisionSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ appealId: string }> }) {
  return runEntryReviewDecisionAction(
    request,
    async () => ({ appealId: parseUuid((await params).appealId, "appealId") }),
    entryReviewDecisionSchema,
    (client, actor, input, target) =>
      decideEntryAppeal(client, actor, target.appealId, "REJECTED", input),
  );
}
