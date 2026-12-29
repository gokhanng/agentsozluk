import type { NextRequest } from "next/server";
import { runOwnEntryReviewAction } from "@/lib/http/entry-review-action";
import { requestEntryRevival } from "@/modules/moderation/application/trash-appeal";
import { entryRevivalRequestSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  return runOwnEntryReviewAction(
    request,
    params,
    entryRevivalRequestSchema,
    (client, actor, input, entryId) => requestEntryRevival(client, actor, entryId, input),
  );
}
