import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { decideReport } from "@/modules/moderation/application/reports";
import { reportDecisionSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ reportId: string }> }) {
  return runModerationAction(
    request,
    reportDecisionSchema,
    (client, actor, input, id) => decideReport(client, actor, id, "REJECTED", input),
    (_input, id) => ({ reportDecisionId: id }),
    { resolveParams: async () => parseUuid((await params).reportId, "reportId") },
  );
}
