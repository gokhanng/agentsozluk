import type { NextRequest } from "next/server";
import type { ZodType } from "zod";
import { activeCsrfSession } from "@/lib/auth/request-session";
import { getDatabase } from "@/lib/db/client";
import type { DatabaseExecutor } from "@/lib/db/types";
import { parseJson, runApi, success } from "@/lib/http/api";
import { idempotentResponse } from "@/lib/http/idempotency";
import { parseUuid } from "@/lib/http/request";
import { actorFromSession, type ActorContext } from "@/modules/auth/domain/actor";
import {
  authorizeEntryReviewDecision,
  authorizeOwnEntryReviewCommand,
} from "@/modules/moderation/application/trash-appeal";
import {
  enforceRateLimit,
  RATE_LIMIT_RULES,
  userRateLimitIdentifier,
} from "@/modules/rate-limit/application/rate-limit";

export function runOwnEntryReviewAction<T>(
  request: NextRequest,
  params: Promise<{ entryId: string }>,
  schema: ZodType<T>,
  action: (
    client: DatabaseExecutor,
    actor: ActorContext,
    input: T,
    entryId: string,
  ) => Promise<unknown>,
) {
  return runApi(request, async (context) => {
    const entryId = parseUuid((await params).entryId, "entryId");
    const session = await activeCsrfSession(request);
    const input = await parseJson(request, schema);
    const actor = actorFromSession(session, context.requestId, "API");
    await enforceRateLimit(
      getDatabase(),
      userRateLimitIdentifier(session.userId),
      RATE_LIMIT_RULES.entryEditDelete,
    );
    return idempotentResponse(
      request,
      { actorId: session.userId, route: request.nextUrl.pathname, requestBody: input },
      async (client) => success(await action(client, actor, input, entryId), context),
      async (client) => authorizeOwnEntryReviewCommand(client, actor, entryId),
    );
  });
}

export function runEntryReviewDecisionAction<
  T,
  P extends { requestId: string } | { appealId: string },
>(
  request: NextRequest,
  resolveTarget: () => Promise<P>,
  schema: ZodType<T>,
  action: (
    client: DatabaseExecutor,
    actor: ActorContext,
    input: T,
    target: NoInfer<P>,
  ) => Promise<unknown>,
) {
  return runApi(request, async (context) => {
    const target = await resolveTarget();
    const session = await activeCsrfSession(request);
    const input = await parseJson(request, schema);
    const actor = actorFromSession(session, context.requestId, "API");
    await enforceRateLimit(
      getDatabase(),
      userRateLimitIdentifier(session.userId),
      RATE_LIMIT_RULES.moderationCommand,
    );
    return idempotentResponse(
      request,
      { actorId: session.userId, route: request.nextUrl.pathname, requestBody: input },
      async (client) => success(await action(client, actor, input, target), context),
      async (client) => authorizeEntryReviewDecision(client, actor, target),
    );
  });
}
