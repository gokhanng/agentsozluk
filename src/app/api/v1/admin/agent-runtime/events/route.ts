import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requestSession, sessionToken } from "@/lib/auth/request-session";
import { getDatabase } from "@/lib/db/client";
import { runApi, success } from "@/lib/http/api";
import { AppError } from "@/lib/http/errors";
import { createAdminRuntimeEventsStream } from "@/lib/http/runtime-events-stream";
import { authorizeAgentAdmin } from "@/modules/agents";
import { listRuntimeEventsForActiveSession } from "@/modules/agents/application/runtime-events-stream";
import { actorFromSession } from "@/modules/auth/domain/actor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PG_BIGINT = 9223372036854775807n;
const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

function eventId(value: string | null): bigint | undefined {
  if (!value) return undefined;
  if (!/^[1-9]\d{0,18}$/u.test(value))
    throw new AppError("VALIDATION_ERROR", 422, "Geçerli bir event kimliği gönderin.");
  const parsed = BigInt(value);
  if (parsed > MAX_PG_BIGINT)
    throw new AppError("VALIDATION_ERROR", 422, "Geçerli bir event kimliği gönderin.");
  return parsed;
}

function takeValue(value: string | null): number {
  const parsed = Number(value ?? 50);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? Math.min(parsed, 100) : 50;
}

async function handleEventsRequest(request: NextRequest, headOnly: boolean) {
  const isHead = headOnly || request.method === "HEAD";
  const response = await runApi(request, async (context) => {
    const session = await requestSession(request);
    const rawSessionToken = sessionToken(request);
    const actor = actorFromSession(session, context.requestId, "API");
    const url = new URL(request.url);
    const rawAfterId = url.searchParams.get("afterId");
    const afterId = eventId(
      rawAfterId !== null && rawAfterId !== "" ? rawAfterId : request.headers.get("last-event-id"),
    );
    const take = takeValue(url.searchParams.get("limit"));
    const includeTechnical = url.searchParams.get("technical") === "1";
    const isPoll = url.searchParams.get("poll") === "1";
    if (isHead) {
      await authorizeAgentAdmin(getDatabase(), actor);
      return new NextResponse(null, {
        status: 200,
        headers: isPoll ? { "Content-Type": "application/json" } : SSE_HEADERS,
      });
    }
    if (isPoll) {
      return success(
        await listRuntimeEventsForActiveSession(getDatabase(), {
          rawSessionToken,
          expectedSessionId: session.id,
          expectedUserId: session.userId,
          requestId: context.requestId,
          ...(afterId !== undefined ? { afterId } : {}),
          take,
          includeTechnical,
        }),
        context,
      );
    }
    await authorizeAgentAdmin(getDatabase(), actor);
    const stream = createAdminRuntimeEventsStream({
      signal: request.signal,
      ...(afterId !== undefined ? { initialCursor: afterId } : {}),
      fetchEvents: (cursor, streamSignal) => {
        if (streamSignal.aborted) return Promise.resolve([]);
        return listRuntimeEventsForActiveSession(getDatabase(), {
          rawSessionToken,
          expectedSessionId: session.id,
          expectedUserId: session.userId,
          requestId: context.requestId,
          ...(cursor !== undefined ? { afterId: cursor } : {}),
          take,
          includeTechnical,
          isAborted: () => streamSignal.aborted,
        });
      },
    });
    return new NextResponse(stream, { headers: SSE_HEADERS });
  });
  if (!isHead || response.body === null) return response;
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

export function GET(request: NextRequest) {
  return handleEventsRequest(request, false);
}

export function HEAD(request: NextRequest) {
  return handleEventsRequest(request, true);
}
