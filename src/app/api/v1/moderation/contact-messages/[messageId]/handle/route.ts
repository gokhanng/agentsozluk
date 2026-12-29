import type { NextRequest } from "next/server";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { resolveContactMessage } from "@/modules/contact/application/contact";
import { contactMessageHandleSchema } from "@/modules/contact/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  return runModerationAction(
    request,
    contactMessageHandleSchema,
    (client, actor, input, id) => resolveContactMessage(client, actor, id, input),
    {},
    { resolveParams: async () => parseUuid((await params).messageId, "messageId") },
  );
}
