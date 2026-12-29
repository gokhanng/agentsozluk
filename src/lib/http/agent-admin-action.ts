import type { NextRequest } from "next/server";
import type { ZodType } from "zod";
import { activeCsrfSession } from "@/lib/auth/request-session";
import { getDatabase } from "@/lib/db/client";
import type { DatabaseExecutor } from "@/lib/db/types";
import { parseJson, runApi, success } from "@/lib/http/api";
import { idempotentResponse } from "@/lib/http/idempotency";
import type { JsonValue } from "@/modules/idempotency/domain/idempotency";
import { authorizeAgentAdmin } from "@/modules/agents/application/authorization";
import { actorFromSession, type ActorContext } from "@/modules/auth/domain/actor";
import {
  enforceRateLimit,
  RATE_LIMIT_RULES,
  userRateLimitIdentifier,
} from "@/modules/rate-limit/application/rate-limit";

export function runAgentAdminAction<T, P = undefined>(
  request: NextRequest,
  schema: ZodType<T>,
  action: (
    client: DatabaseExecutor,
    actor: ActorContext,
    input: T,
    params: NoInfer<P>,
  ) => Promise<unknown>,
  options: {
    storedBodyTransform?: (body: JsonValue) => JsonValue;
    // Yalnız yeniden çalışması güvenli taze inceleme işlemleri için.
    refreshOnReplay?: boolean;
    resolveParams?: () => Promise<P> | P;
  } = {},
) {
  return runApi(request, async (context) => {
    const resolvedParams = (options.resolveParams ? await options.resolveParams() : undefined) as P;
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
      {
        actorId: session.userId,
        route: request.nextUrl.pathname,
        requestBody: input,
        retryOnLockConflict: true,
      },
      async (client) => success(await action(client, actor, input, resolvedParams), context),
      async (client) => authorizeAgentAdmin(client, actor),
      options.storedBodyTransform,
      options.refreshOnReplay
        ? async (_body, client) =>
            (await success(
              await action(client, actor, input, resolvedParams),
              context,
            ).json()) as JsonValue
        : undefined,
    );
  });
}
