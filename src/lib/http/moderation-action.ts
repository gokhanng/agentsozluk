import type { NextRequest } from "next/server";
import type { ZodType } from "zod";
import { activeCsrfSession } from "@/lib/auth/request-session";
import { getDatabase } from "@/lib/db/client";
import type { DatabaseExecutor } from "@/lib/db/types";
import { parseJson, runApi, success } from "@/lib/http/api";
import { AppError } from "@/lib/http/errors";
import { idempotentResponse } from "@/lib/http/idempotency";
import { actorFromSession, type ActorContext } from "@/modules/auth/domain/actor";
import {
  authorizeModerationCommand,
  type ModerationAuthorizationOptions,
} from "@/modules/moderation/application/authorization";
import {
  MODERATION_CAPABILITIES,
  type ModerationCapabilityName,
} from "@/modules/moderation/domain/gammaz";
import {
  enforceRateLimit,
  RATE_LIMIT_RULES,
  userRateLimitIdentifier,
} from "@/modules/rate-limit/application/rate-limit";

export function parseModerationCapability(value: string): ModerationCapabilityName {
  if (
    typeof value !== "string" ||
    !MODERATION_CAPABILITIES.includes(value as ModerationCapabilityName)
  )
    throw new AppError("VALIDATION_ERROR", 422, "Geçersiz moderasyon capability değeri.", {
      capability: ["Geçersiz moderasyon capability değeri."],
    });
  return value as ModerationCapabilityName;
}

type ModerationAuthorization<T, P = undefined> =
  | ModerationAuthorizationOptions
  | ((input: T, params: NoInfer<P>) => ModerationAuthorizationOptions);

export function runModerationAction<T, P = undefined>(
  request: NextRequest,
  schema: ZodType<T>,
  action: (
    client: DatabaseExecutor,
    actor: ActorContext,
    input: T,
    params: NoInfer<P>,
  ) => Promise<unknown>,
  authorization: ModerationAuthorization<T, P> = {},
  options: {
    /*
      Yetki denetiminden sonra, kayıtlı yanıtın tekrar oynatılmasından önce çalışan ek kapı.
      Oturum, CSRF ve hız sınırından sonra gelir; bu yüzden kota sözleşmesini bozmaz (Astra, #365).
    */
    commandGate?: () => void;
    resolveParams?: () => Promise<P> | P;
  } = {},
) {
  return runApi(request, async (context) => {
    const resolvedParams = (options.resolveParams ? await options.resolveParams() : undefined) as P;
    const session = await activeCsrfSession(request);
    const input = await parseJson(request, schema);
    const actor = actorFromSession(session, context.requestId, "API");
    const authorizationOptions =
      typeof authorization === "function" ? authorization(input, resolvedParams) : authorization;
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
      async (client) => {
        await authorizeModerationCommand(client, actor, authorizationOptions);
        options.commandGate?.();
      },
    );
  });
}
