import type { NextRequest } from "next/server";
import { parseUuid } from "@/lib/http/request";
import { runUkteAction } from "@/lib/http/ukte-action";
import { withdrawUkte } from "@/modules/uktes/application/uktes";
import { ukteWithdrawSchema } from "@/modules/uktes/validation/schemas";
export const runtime = "nodejs";
export function POST(request: NextRequest, { params }: { params: Promise<{ ukteId: string }> }) {
  return runUkteAction(
    request,
    ukteWithdrawSchema,
    "WITHDRAW",
    (db, actor, _input, id) => withdrawUkte(db, actor, id),
    async () => parseUuid((await params).ukteId, "ukteId"),
  );
}
