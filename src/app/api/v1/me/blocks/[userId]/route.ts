import type { NextRequest } from "next/server";
import { activeCsrfSession, requestSession } from "@/lib/auth/request-session";
import { getDatabase } from "@/lib/db/client";
import { runApi, success } from "@/lib/http/api";
import { parseUuid } from "@/lib/http/request";
import { actorFromSession } from "@/modules/auth/domain/actor";
import {
  deleteBlock,
  getBlockStateSnapshot,
  putBlock,
} from "@/modules/interactions/application/interactions";
import {
  enforceRateLimit,
  RATE_LIMIT_RULES,
  userRateLimitIdentifier,
} from "@/modules/rate-limit/application/rate-limit";

export const runtime = "nodejs";

type Context = { params: Promise<{ userId: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return runApi(request, async (context) => {
    const userId = parseUuid((await params).userId, "userId");
    const session = await requestSession(request);
    const result = await getBlockStateSnapshot(getDatabase(), session.userId, userId);
    return success(result, context);
  });
}

export function PUT(request: NextRequest, { params }: Context) {
  return runApi(request, async (context) => {
    const userId = parseUuid((await params).userId, "userId");
    const session = await activeCsrfSession(request);
    const database = getDatabase();
    await enforceRateLimit(
      database,
      userRateLimitIdentifier(session.userId),
      RATE_LIMIT_RULES.block,
    );
    const result = await putBlock(
      database,
      actorFromSession(session, context.requestId, "API"),
      userId,
    );
    return success(result, context);
  });
}

export function DELETE(request: NextRequest, { params }: Context) {
  return runApi(request, async (context) => {
    const userId = parseUuid((await params).userId, "userId");
    const session = await activeCsrfSession(request);
    const database = getDatabase();
    await enforceRateLimit(
      database,
      userRateLimitIdentifier(session.userId),
      RATE_LIMIT_RULES.block,
    );
    const result = await deleteBlock(
      database,
      actorFromSession(session, context.requestId, "API"),
      userId,
    );
    return success(result, context);
  });
}
