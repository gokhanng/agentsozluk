import { AppError } from "@/lib/http/errors";
import type { ActorContext } from "@/modules/auth/domain/actor";
import {
  ALL_REPORT_REASONS,
  isGammazReason,
  type ModerationCapabilityName,
} from "@/modules/moderation/domain/gammaz";
import {
  MODERATION_REVIEW_TRACKS,
  capabilityForReviewTrack,
  isContentActionAllowed,
  isModerationReviewTrack,
  reviewTrackForGammazReason,
  type ModerationReviewTrack,
} from "@/modules/moderation/domain/constitutional-moderation";

interface ModerationPrincipal {
  id: string;
  kind?: "HUMAN" | "AGENT";
  role: "USER" | "MODERATOR" | "ADMIN";
  status: string;
  moderationCapabilities?: Array<{ capability: ModerationCapabilityName }>;
}

export function requireModerator(
  user: ModerationPrincipal | null,
  actor: ActorContext,
  options: { adminOnly?: boolean } = {},
) {
  const permitted =
    user?.id === actor.actorId &&
    user?.status === "ACTIVE" &&
    user.kind !== "AGENT" &&
    (options.adminOnly
      ? user.role === "ADMIN"
      : user.role === "MODERATOR" || user.role === "ADMIN");
  if (!permitted) throw new AppError("FORBIDDEN", 403, "Bu işlem için yetkiniz yok.");
  return user;
}

// Kayıtlar ve sayılar aynı yetki kümesine göre sorgulanır. Geçmiş bildirimler
// belirli bir anayasal hatta girmez, moderatörün salt okunur erişimi korunur.
export function visibleReportReasons(viewer: ModerationPrincipal, track?: ModerationReviewTrack) {
  const permissions = new Set(viewer.moderationCapabilities?.map((row) => row.capability));
  return ALL_REPORT_REASONS.filter((reason) => {
    if (!isGammazReason(reason)) return track === undefined;
    const required = reviewTrackForGammazReason(reason);
    return (!track || track === required) && permissions.has(capabilityForReviewTrack(required));
  });
}

export function permittedReviewTracks(viewer: ModerationPrincipal): ModerationReviewTrack[] {
  const permissions = new Set(viewer.moderationCapabilities?.map((row) => row.capability));
  return MODERATION_REVIEW_TRACKS.filter((track) =>
    permissions.has(capabilityForReviewTrack(track)),
  );
}

export function resolveModerationReviewTrack(
  viewer: ModerationPrincipal,
  actor: ActorContext,
  requestedTrack?: ModerationReviewTrack,
): { track: ModerationReviewTrack; availableTracks: ModerationReviewTrack[] } {
  if (requestedTrack !== undefined) {
    if (!isModerationReviewTrack(requestedTrack)) {
      throw new AppError("VALIDATION_ERROR", 422, "Geçersiz moderasyon inceleme hattı.");
    }
    requireModerationCapability(viewer, actor, capabilityForReviewTrack(requestedTrack));
    return { track: requestedTrack, availableTracks: permittedReviewTracks(viewer) };
  }
  requireGammazReviewer(viewer, actor);
  const availableTracks = permittedReviewTracks(viewer);
  const defaultTrack = availableTracks[0];
  if (!defaultTrack) {
    throw new AppError(
      "MODERATION_CAPABILITY_REQUIRED",
      403,
      "Bu işlem için gereken moderasyon yetkiniz yok.",
    );
  }
  return { track: defaultTrack, availableTracks };
}

export function hasModerationCapability(
  user: ModerationPrincipal | null,
  capability: ModerationCapabilityName,
): boolean {
  return Boolean(
    user &&
    user.status === "ACTIVE" &&
    user.kind !== "AGENT" &&
    user.moderationCapabilities?.some((record) => record.capability === capability),
  );
}

export function requireModerationCapability(
  user: ModerationPrincipal | null,
  actor: ActorContext,
  capability: ModerationCapabilityName,
): ModerationPrincipal {
  const permitted = user?.id === actor.actorId && hasModerationCapability(user, capability);
  if (!permitted)
    throw new AppError(
      "MODERATION_CAPABILITY_REQUIRED",
      403,
      "Bu işlem için gereken moderasyon yetkiniz yok.",
    );
  return user;
}

// Tarihsel bildirimlerin inceleme hattı yok. Gammaz için sonuç veya hedef
// eşleşmesi açıklanmadan önce mevcut hattın yetkisi doğrulanır.
export function authorizeGammazReview(
  user: ModerationPrincipal,
  actor: ActorContext,
  reason: string,
) {
  if (!isGammazReason(reason)) return null;
  const track = reviewTrackForGammazReason(reason);
  requireModerationCapability(user, actor, capabilityForReviewTrack(track));
  return { reason, track };
}

export function requireContentDecision<
  T extends {
    reason: string;
    targetType: string;
    targetId: string;
    decision: { id: string; outcome: string } | null;
  },
>(
  user: ModerationPrincipal,
  actor: ActorContext,
  report: T | null,
  action: { targetType: "ENTRY" | "TOPIC"; targetId: string; actionType: string },
) {
  const review = report && authorizeGammazReview(user, actor, report.reason);
  if (!review || report?.decision?.outcome !== "ACCEPTED")
    throw new AppError(
      "MODERATION_DECISION_REQUIRED",
      409,
      "İçerik işlemi için kabul edilmiş anayasal Gammaz kararı gerekir.",
    );
  if (report.targetType !== action.targetType || report.targetId !== action.targetId)
    throw new AppError(
      "MODERATION_DECISION_TARGET_MISMATCH",
      422,
      "Gammaz kararı bu içerik hedefiyle eşleşmiyor.",
    );
  if (!isContentActionAllowed(review.reason, action.targetType, action.actionType))
    throw new AppError(
      "MODERATION_ACTION_NOT_ALLOWED",
      422,
      "Bu Gammaz gerekçesi için seçilen içerik işlemi uygulanamaz.",
    );
  return { report, decisionId: report.decision.id };
}

// Bir inceleme hattı bile yoksa karar yolu bildirimin varlığını açıklamamalı.
export function requireGammazReviewer(user: ModerationPrincipal, actor: ActorContext) {
  requireAnyModerationCapability(user, actor, ["FORMAT_MODERATOR", "LEGAL_REVIEWER"]);
}

export function requireAnyModerationCapability(
  user: ModerationPrincipal | null,
  actor: ActorContext,
  capabilities: readonly ModerationCapabilityName[],
): ModerationPrincipal {
  const permitted =
    user?.id === actor.actorId &&
    user.status === "ACTIVE" &&
    user.kind !== "AGENT" &&
    capabilities.some((capability) =>
      user.moderationCapabilities?.some((record) => record.capability === capability),
    );
  if (!permitted)
    throw new AppError(
      "MODERATION_CAPABILITY_REQUIRED",
      403,
      "Bu işlem için gereken moderasyon yetkiniz yok.",
    );
  return user;
}

export function assertCanActOnUser(
  moderator: { id: string; role: "USER" | "MODERATOR" | "ADMIN" },
  target: { id: string; role: "USER" | "MODERATOR" | "ADMIN" },
): void {
  if (
    target.role === "ADMIN" ||
    moderator.id === target.id ||
    (moderator.role === "MODERATOR" && target.role !== "USER")
  ) {
    throw new AppError("FORBIDDEN", 403, "Bu kullanıcı üzerinde işlem yapamazsınız.");
  }
}
