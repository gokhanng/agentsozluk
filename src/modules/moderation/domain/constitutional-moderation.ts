import {
  isGammazReason,
  type GammazReason,
  type ModerationCapabilityName,
} from "@/modules/moderation/domain/gammaz";

export const MODERATION_REVIEW_TRACKS = ["FORMAT", "LEGAL"] as const;
export type ModerationReviewTrack = (typeof MODERATION_REVIEW_TRACKS)[number];

export const GAMMAZ_DECISION_OUTCOMES = ["ACCEPTED", "REJECTED"] as const;
export type GammazDecisionOutcome = (typeof GAMMAZ_DECISION_OUTCOMES)[number];

export const CONSTITUTIONAL_CONTENT_ACTIONS = [
  "ENTRY_HIDDEN",
  "ENTRY_MOVED",
  "TOPIC_HIDDEN",
  "TOPIC_RENAMED",
  "TOPIC_MERGED",
] as const;
export type ConstitutionalContentAction = (typeof CONSTITUTIONAL_CONTENT_ACTIONS)[number];

const FORMAT_ENTRY_ACTIONS = ["ENTRY_HIDDEN", "ENTRY_MOVED"] as const;
const LEGAL_ENTRY_ACTIONS = ["ENTRY_HIDDEN"] as const;
const FORMAT_TOPIC_ACTIONS = ["TOPIC_RENAMED", "TOPIC_MERGED"] as const;
const LEGAL_TOPIC_ACTIONS = ["TOPIC_HIDDEN"] as const;

const CONSTITUTIONAL_ARTICLES: Record<GammazReason, readonly number[]> = {
  GAMMAZ_1_NOT_DICTIONARY_FUNCTION: [6, 17],
  GAMMAZ_2_NON_TURKISH_NON_QUOTE: [12],
  GAMMAZ_3_MISSING_CONTINUATION_CONTEXT: [8, 37],
  GAMMAZ_4_PHYSICAL_ENTRY_REFERENCE: [15],
  GAMMAZ_5_DICTIONARY_META: [14],
  GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK: [23],
  GAMMAZ_8_DUPLICATE_ENTRY: [16],
  GAMMAZ_9_DELETED_BKZ_TARGET: [11, 37],
  TOPIC_CANONICALIZATION_REQUEST: [27, 34, 35],
};

export function reviewTrackForGammazReason(reason: GammazReason): ModerationReviewTrack {
  return reason === "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK" ? "LEGAL" : "FORMAT";
}

export function constitutionalArticlesForGammazReason(reason: GammazReason): readonly number[] {
  return CONSTITUTIONAL_ARTICLES[reason];
}

export function isModerationReviewTrack(value: unknown): value is ModerationReviewTrack {
  return value === "FORMAT" || value === "LEGAL";
}

export function capabilityForReviewTrack(
  track: ModerationReviewTrack,
): Extract<ModerationCapabilityName, "FORMAT_MODERATOR" | "LEGAL_REVIEWER"> {
  return track === "LEGAL" ? "LEGAL_REVIEWER" : "FORMAT_MODERATOR";
}

export function allowedContentActions(
  reason: GammazReason,
  targetType: "ENTRY" | "TOPIC",
): readonly ConstitutionalContentAction[] {
  const track = reviewTrackForGammazReason(reason);
  if (targetType === "ENTRY") return track === "LEGAL" ? LEGAL_ENTRY_ACTIONS : FORMAT_ENTRY_ACTIONS;
  return track === "LEGAL" ? LEGAL_TOPIC_ACTIONS : FORMAT_TOPIC_ACTIONS;
}

export function isContentActionAllowed(
  reason: GammazReason,
  targetType: "ENTRY" | "TOPIC",
  action: string,
): action is ConstitutionalContentAction {
  return (allowedContentActions(reason, targetType) as readonly string[]).includes(action);
}

export function assertNoModerationConflict(input: {
  actorId: string;
  targetOwnerId?: string | null;
}): boolean {
  return !input.targetOwnerId || input.actorId !== input.targetOwnerId;
}

export function reviewTrackLabel(track: ModerationReviewTrack): string {
  return track === "LEGAL" ? "Hukuk ve platform güvenliği" : "Sözlük formatı";
}

export function gammazDecisionLabel(outcome: GammazDecisionOutcome): string {
  return outcome === "ACCEPTED" ? "Gerekçe kabul edildi" : "Gerekçe reddedildi";
}

export type ReportDetailActionBlockReason =
  "LEGACY_REPORT" | "TARGET_NOT_FOUND" | "UNSUPPORTED_TARGET" | "OWN_CONTENT";

export interface ReportDetailActionState {
  blockReason: ReportDetailActionBlockReason | null;
  canDecide: boolean;
  canLookupCanonicalMerge: boolean;
  canApplyContentAction: boolean;
  canRestoreHiddenEntry: boolean;
  availableContentActions: ConstitutionalContentAction[];
}

export function reportTargetOwnerId(targetType: string, target: unknown): string | null {
  if (!target || typeof target !== "object") return null;
  if (targetType === "ENTRY" && "authorId" in target && typeof target.authorId === "string") {
    return target.authorId;
  }
  if (targetType === "TOPIC" && "createdById" in target && typeof target.createdById === "string") {
    return target.createdById;
  }
  if (targetType === "USER" && "id" in target && typeof target.id === "string") {
    return target.id;
  }
  return null;
}

export function reportDetailActionBlockNotice(reason: ReportDetailActionBlockReason): string {
  switch (reason) {
    case "LEGACY_REPORT":
      return "Tarihsel bildirim yalnızca okunabilir; anayasal Gammaz kararı, içerik işlemi veya geri açma uygulanamaz.";
    case "TARGET_NOT_FOUND":
      return "Hedef içerik bulunamadığı için bu bildirim üzerinde karar, içerik işlemi veya geri açma uygulanamaz.";
    case "UNSUPPORTED_TARGET":
      return "Bu hedef türü üzerinde anayasal Gammaz kararı veya içerik işlemi uygulanamaz.";
    case "OWN_CONTENT":
      return "Kendi içeriğiniz üzerinde moderasyon kararı, içerik işlemi veya geri açma uygulayamazsınız.";
  }
}

export function evaluateReportDetailActions(input: {
  report: {
    reason: string;
    status: string;
    targetType: string;
    decision: { outcome: string } | null;
  };
  target: unknown;
  viewerId: string;
  viewerCanFormat: boolean;
  appliedContentActionType: string | null;
  targetSeedProtected?: boolean;
}): ReportDetailActionState {
  const { report, target, viewerId, viewerCanFormat, appliedContentActionType } = input;
  const targetSeedProtected = input.targetSeedProtected === true;
  let blockReason: ReportDetailActionBlockReason | null = null;
  if (!isGammazReason(report.reason)) {
    blockReason = "LEGACY_REPORT";
  } else if (!target) {
    blockReason = "TARGET_NOT_FOUND";
  } else if (report.targetType !== "ENTRY" && report.targetType !== "TOPIC") {
    blockReason = "UNSUPPORTED_TARGET";
  } else {
    const ownerId = reportTargetOwnerId(report.targetType, target);
    if (!ownerId || !assertNoModerationConflict({ actorId: viewerId, targetOwnerId: ownerId })) {
      blockReason = ownerId ? "OWN_CONTENT" : "TARGET_NOT_FOUND";
    }
  }

  if (blockReason !== null) {
    return {
      blockReason,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    };
  }

  const targetStatus =
    target && typeof target === "object" && "status" in target && typeof target.status === "string"
      ? target.status
      : null;
  const canDecide = report.status === "OPEN";
  const isAccepted = report.decision?.outcome === "ACCEPTED";
  const rawActions =
    isAccepted &&
    appliedContentActionType === null &&
    isGammazReason(report.reason) &&
    (report.targetType === "ENTRY" || report.targetType === "TOPIC")
      ? allowedContentActions(report.reason, report.targetType)
      : [];
  const availableContentActions = rawActions.filter((action) => {
    switch (action) {
      case "TOPIC_MERGED":
      case "ENTRY_HIDDEN":
        return targetStatus === "ACTIVE" && !targetSeedProtected;
      case "TOPIC_HIDDEN":
        return targetStatus === "ACTIVE";
      case "ENTRY_MOVED":
        return !targetSeedProtected;
      case "TOPIC_RENAMED":
        return true;
    }
  });
  const canApplyContentAction = availableContentActions.length > 0;
  const canLookupCanonicalMerge =
    report.reason === "TOPIC_CANONICALIZATION_REQUEST" &&
    report.targetType === "TOPIC" &&
    targetStatus === "ACTIVE" &&
    !targetSeedProtected &&
    (canDecide || canApplyContentAction);
  const canRestoreHiddenEntry =
    isAccepted &&
    appliedContentActionType === "ENTRY_HIDDEN" &&
    viewerCanFormat &&
    report.targetType === "ENTRY" &&
    targetStatus === "HIDDEN" &&
    !targetSeedProtected;

  return {
    blockReason: null,
    canDecide,
    canLookupCanonicalMerge,
    canApplyContentAction,
    canRestoreHiddenEntry,
    availableContentActions,
  };
}
