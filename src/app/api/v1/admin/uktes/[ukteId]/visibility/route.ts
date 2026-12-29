import type { NextRequest } from "next/server";
import { parseUuid } from "@/lib/http/request";
import { runUkteAction } from "@/lib/http/ukte-action";
import { setUkteVisibility } from "@/modules/uktes/application/uktes";
import { ukteVisibilitySchema } from "@/modules/uktes/validation/schemas";
export const runtime = "nodejs";
export function POST(request: NextRequest, { params }: { params: Promise<{ ukteId: string }> }) {
  return runUkteAction(
    request,
    ukteVisibilitySchema,
    "ADMIN",
    (db, actor, input, id) => setUkteVisibility(db, actor, id, input),
    async () => parseUuid((await params).ukteId, "ukteId"),
  );
}
