import { inTransaction } from "@/lib/db/transaction";
import type { DatabaseExecutor, TransactionClient } from "@/lib/db/types";
import { AppError } from "@/lib/http/errors";
import type { ActorContext } from "@/modules/auth/domain/actor";
import { lockUserStates } from "@/modules/auth/repository/users";
import {
  assertCanActOnUser,
  authorizeGammazReview,
  requireContentDecision,
  requireGammazReviewer,
  requireModerationCapability,
  requireModerator,
} from "@/modules/moderation/domain/authorization";
import { assertNoModerationConflict } from "@/modules/moderation/domain/constitutional-moderation";
import {
  findContentAuthorizationTarget,
  findReportAuthorizationContext,
  findModerationAuthorizationTarget,
  findModerationPrincipal,
} from "@/modules/moderation/repository/authorization";

export interface ModerationAuthorizationOptions {
  adminOnly?: boolean;
  targetUserId?: string;
  allowSelfAdminTarget?: boolean;
  reportDecisionId?: string;
  contentAction?: {
    sourceReportId?: string;
    targetType: "ENTRY" | "TOPIC";
    targetId: string;
    actionType: string;
  };
}

// HTTP ön denetimi ve yazma işlemi kendi işleminde aynı sırayı uygular.
// Rol ve ilgili yetki doğrulanmadan hedefin varlığını ya da sahibini sorgulama.
export async function authorizeContentAction(
  transaction: TransactionClient,
  actor: ActorContext,
  moderator: ReturnType<typeof requireModerator>,
  action: NonNullable<ModerationAuthorizationOptions["contentAction"]>,
) {
  let relation: { reportId: string; decisionId: string } | null = null;
  if (action.sourceReportId) {
    requireGammazReviewer(moderator, actor);
    const source = await findReportAuthorizationContext(transaction, action.sourceReportId);
    const { report, decisionId } = requireContentDecision(moderator, actor, source, action);
    relation = { reportId: report.id, decisionId };
  } else {
    requireModerationCapability(moderator, actor, "FORMAT_MODERATOR");
  }
  const target = await findContentAuthorizationTarget(
    transaction,
    action.targetType,
    action.targetId,
  );
  if (
    target &&
    !assertNoModerationConflict({
      actorId: actor.actorId,
      targetOwnerId: target.targetOwnerId,
    })
  )
    throw new AppError(
      "MODERATION_CONFLICT_OF_INTEREST",
      403,
      "Kendi içeriğiniz üzerinde moderasyon işlemi yapamazsınız.",
    );
  return { target, relation };
}

/**
 * Read-only authorization preflight for idempotent moderation HTTP commands.
 *
 * Mutation services deliberately repeat these checks in their own transaction.
 * This preflight exists so a stored response cannot bypass current actor or
 * target-user authorization.
 */
export function authorizeModerationCommand(
  client: DatabaseExecutor,
  actor: ActorContext,
  options: ModerationAuthorizationOptions = {},
): Promise<void> {
  return inTransaction(client, async (transaction) => {
    await lockUserStates(transaction, [
      { userId: actor.actorId, mode: "shared" },
      ...(options.targetUserId
        ? [{ userId: options.targetUserId, mode: "exclusive" } as const]
        : []),
    ]);
    const moderator = requireModerator(
      await findModerationPrincipal(transaction, actor.actorId),
      actor,
      options.adminOnly === undefined ? {} : { adminOnly: options.adminOnly },
    );
    if (options.contentAction) {
      const { target } = await authorizeContentAction(
        transaction,
        actor,
        moderator,
        options.contentAction,
      );
      if (!target) throw new AppError("REPORT_NOT_FOUND", 404, "İçerik bulunamadı.");
      return;
    }
    if (options.reportDecisionId) {
      requireGammazReviewer(moderator, actor);
      const reportContext = await findReportAuthorizationContext(
        transaction,
        options.reportDecisionId,
      );
      if (!reportContext || !authorizeGammazReview(moderator, actor, reportContext.reason))
        throw new AppError("REPORT_NOT_FOUND", 404, "Gammaz bulunamadı.");
      const owner = await findContentAuthorizationTarget(
        transaction,
        reportContext.targetType,
        reportContext.targetId,
      );
      if (
        !owner ||
        !assertNoModerationConflict({
          actorId: actor.actorId,
          targetOwnerId: owner.targetOwnerId,
        })
      )
        throw new AppError(
          "MODERATION_CONFLICT_OF_INTEREST",
          403,
          "Kendi içeriğiniz hakkında moderasyon kararı veremezsiniz.",
        );
      return;
    }
    if (!options.targetUserId) return;
    const target = await findModerationAuthorizationTarget(transaction, options.targetUserId);
    if (!target) throw new AppError("USER_NOT_FOUND", 404, "Kullanıcı bulunamadı.");
    if (options.allowSelfAdminTarget) {
      if (!options.adminOnly)
        throw new AppError(
          "FORBIDDEN",
          403,
          "Kendi hesabını hedefleyen işlem yalnız admin capability akışında kullanılabilir.",
        );
      return;
    }
    assertCanActOnUser(moderator, target);
  });
}
