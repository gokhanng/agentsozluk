import type { NextRequest } from "next/server";
import { WRITER_INTAKE_CLOSED_MESSAGE, writerIntakeOpen } from "@/config/writer-intake";
import { AppError } from "@/lib/http/errors";
import { runModerationAction } from "@/lib/http/moderation-action";
import { parseUuid } from "@/lib/http/request";
import { approveUserWriter } from "@/modules/moderation/application/actions";
import { moderationReasonSchema } from "@/modules/moderation/validation/schemas";

export const runtime = "nodejs";

export function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  return runModerationAction(
    request,
    moderationReasonSchema,
    (client, actor, input, targetUserId) => approveUserWriter(client, actor, targetUserId, input),
    (_input, targetUserId) => ({ adminOnly: true, targetUserId }),
    {
      resolveParams: async () => parseUuid((await params).userId, "userId"),
      commandGate: () => {
        // Alım kapalıyken kayıtlı bir onayın tekrar oynatılması da reddedilir (Astra, #365).
        if (!writerIntakeOpen())
          throw new AppError("WRITER_INTAKE_CLOSED", 409, WRITER_INTAKE_CLOSED_MESSAGE);
      },
    },
  );
}
