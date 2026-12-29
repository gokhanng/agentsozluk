import type { NextRequest } from "next/server";
import { runOwnEntryReviewAction } from "@/lib/http/entry-review-action";
import { submitEntryAppeal } from "@/modules/moderation/application/trash-appeal";
import { entryAppealSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  return runOwnEntryReviewAction(
    request,
    params,
    entryAppealSchema,
    (client, actor, input, entryId) => submitEntryAppeal(client, actor, entryId, input),
  );
}
