import { describe, expect, it } from "vitest";
import {
  allowedContentActions,
  assertNoModerationConflict,
  capabilityForReviewTrack,
  constitutionalArticlesForGammazReason,
  evaluateReportDetailActions,
  isContentActionAllowed,
  reportDetailActionBlockNotice,
  reportTargetOwnerId,
  reviewTrackForGammazReason,
} from "@/modules/moderation/domain/constitutional-moderation";

describe("constitutional moderation domain", () => {
  it("routes only legal-risk gammazes to the legal queue", () => {
    expect(reviewTrackForGammazReason("GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK")).toBe("LEGAL");
    expect(reviewTrackForGammazReason("GAMMAZ_1_NOT_DICTIONARY_FUNCTION")).toBe("FORMAT");
    expect(reviewTrackForGammazReason("TOPIC_CANONICALIZATION_REQUEST")).toBe("FORMAT");
  });

  it("maps review tracks to independently granted capabilities", () => {
    expect(capabilityForReviewTrack("FORMAT")).toBe("FORMAT_MODERATOR");
    expect(capabilityForReviewTrack("LEGAL")).toBe("LEGAL_REVIEWER");
  });

  it("pins decisions to the applicable constitutional articles", () => {
    expect(constitutionalArticlesForGammazReason("GAMMAZ_1_NOT_DICTIONARY_FUNCTION")).toEqual([
      6, 17,
    ]);
    expect(constitutionalArticlesForGammazReason("GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK")).toEqual([
      23,
    ]);
    expect(constitutionalArticlesForGammazReason("TOPIC_CANONICALIZATION_REQUEST")).toEqual([
      27, 34, 35,
    ]);
  });

  it("keeps format, legal and target action matrices distinct", () => {
    expect(allowedContentActions("GAMMAZ_1_NOT_DICTIONARY_FUNCTION", "ENTRY")).toEqual([
      "ENTRY_HIDDEN",
      "ENTRY_MOVED",
    ]);
    expect(allowedContentActions("GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK", "ENTRY")).toEqual([
      "ENTRY_HIDDEN",
    ]);
    expect(allowedContentActions("TOPIC_CANONICALIZATION_REQUEST", "TOPIC")).toEqual([
      "TOPIC_RENAMED",
      "TOPIC_MERGED",
    ]);
    expect(allowedContentActions("GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK", "TOPIC")).toEqual([
      "TOPIC_HIDDEN",
    ]);
    expect(isContentActionAllowed("TOPIC_CANONICALIZATION_REQUEST", "TOPIC", "TOPIC_HIDDEN")).toBe(
      false,
    );
  });

  it("fails closed when the moderator owns the target", () => {
    expect(assertNoModerationConflict({ actorId: "actor", targetOwnerId: "actor" })).toBe(false);
    expect(assertNoModerationConflict({ actorId: "actor", targetOwnerId: "author" })).toBe(true);
    expect(assertNoModerationConflict({ actorId: "actor", targetOwnerId: null })).toBe(true);
  });

  it("extracts owner identifiers only for matching target shapes", () => {
    expect(reportTargetOwnerId("ENTRY", { authorId: "u1" })).toBe("u1");
    expect(reportTargetOwnerId("TOPIC", { createdById: "u2" })).toBe("u2");
    expect(reportTargetOwnerId("USER", { id: "u3" })).toBe("u3");
    expect(reportTargetOwnerId("ENTRY", { createdById: "u2" })).toBeNull();
    expect(reportTargetOwnerId("TOPIC", { authorId: "u1" })).toBeNull();
    expect(reportTargetOwnerId("ENTRY", null)).toBeNull();
    expect(reportTargetOwnerId("ENTRY", { id: "x", status: "ACTIVE" })).toBeNull();
  });

  it("blocks actions for legacy reports regardless of status or target", () => {
    for (const status of ["OPEN", "RESOLVED"] as const) {
      for (const target of [
        { id: "e1", authorId: "other", status: "ACTIVE" },
        { id: "e1", authorId: "viewer", status: "HIDDEN" },
        null,
      ]) {
        const state = evaluateReportDetailActions({
          report: {
            reason: "OFF_TOPIC",
            status,
            targetType: "ENTRY",
            decision: status === "RESOLVED" ? { outcome: "ACCEPTED" } : null,
          },
          target,
          viewerId: "viewer",
          viewerCanFormat: true,
          appliedContentActionType: null,
        });
        expect(state).toEqual({
          blockReason: "LEGACY_REPORT",
          canDecide: false,
          canLookupCanonicalMerge: false,
          canApplyContentAction: false,
          canRestoreHiddenEntry: false,
          availableContentActions: [],
        });
      }
    }
    expect(reportDetailActionBlockNotice("LEGACY_REPORT")).toMatch(/Tarihsel/u);
  });

  it("blocks actions for missing targets, malformed targets and unsupported target types", () => {
    for (const status of ["OPEN", "RESOLVED"] as const) {
      for (const appliedContentActionType of [null, "ENTRY_HIDDEN"] as const) {
        expect(
          evaluateReportDetailActions({
            report: {
              reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
              status,
              targetType: "ENTRY",
              decision: status === "RESOLVED" ? { outcome: "ACCEPTED" } : null,
            },
            target: null,
            viewerId: "viewer",
            viewerCanFormat: true,
            appliedContentActionType,
          }),
        ).toEqual({
          blockReason: "TARGET_NOT_FOUND",
          canDecide: false,
          canLookupCanonicalMerge: false,
          canApplyContentAction: false,
          canRestoreHiddenEntry: false,
          availableContentActions: [],
        });
      }
    }
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "OPEN",
          targetType: "ENTRY",
          decision: null,
        },
        target: { id: "x", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: "TARGET_NOT_FOUND",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
          status: "OPEN",
          targetType: "USER",
          decision: null,
        },
        target: { id: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: "UNSUPPORTED_TARGET",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
  });

  it("blocks decide, canonical merge lookup, content action and restore on own content", () => {
    for (const status of ["OPEN", "RESOLVED"] as const) {
      expect(
        evaluateReportDetailActions({
          report: {
            reason: "TOPIC_CANONICALIZATION_REQUEST",
            status,
            targetType: "TOPIC",
            decision: status === "RESOLVED" ? { outcome: "ACCEPTED" } : null,
          },
          target: { id: "t1", createdById: "viewer", status: "ACTIVE" },
          viewerId: "viewer",
          viewerCanFormat: true,
          appliedContentActionType: null,
        }),
      ).toEqual({
        blockReason: "OWN_CONTENT",
        canDecide: false,
        canLookupCanonicalMerge: false,
        canApplyContentAction: false,
        canRestoreHiddenEntry: false,
        availableContentActions: [],
      });
    }
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "viewer", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: "ENTRY_HIDDEN",
      }),
    ).toEqual({
      blockReason: "OWN_CONTENT",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
  });

  it("preserves open decision, canonical merge lookup, content action and restore for authorized reviewers", () => {
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          targetType: "TOPIC",
          decision: null,
        },
        target: { id: "t1", createdById: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: true,
      canLookupCanonicalMerge: true,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "RESOLVED",
          targetType: "TOPIC",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "t1", createdById: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: true,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["TOPIC_RENAMED", "TOPIC_MERGED"],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          targetType: "TOPIC",
          decision: null,
        },
        target: { id: "t1", createdById: "other", status: "MERGED" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: true,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: "ENTRY_HIDDEN",
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: true,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: false,
        appliedContentActionType: "ENTRY_HIDDEN",
      }).canRestoreHiddenEntry,
    ).toBe(false);
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: "ENTRY_HIDDEN",
      }).canRestoreHiddenEntry,
    ).toBe(false);
  });

  it("filters content actions against non-active target statuses", () => {
    for (const status of ["MERGED", "HIDDEN"] as const) {
      expect(
        evaluateReportDetailActions({
          report: {
            reason: "TOPIC_CANONICALIZATION_REQUEST",
            status: "RESOLVED",
            targetType: "TOPIC",
            decision: { outcome: "ACCEPTED" },
          },
          target: { id: "t1", createdById: "other", status },
          viewerId: "viewer",
          viewerCanFormat: true,
          appliedContentActionType: null,
        }),
      ).toEqual({
        blockReason: null,
        canDecide: false,
        canLookupCanonicalMerge: false,
        canApplyContentAction: true,
        canRestoreHiddenEntry: false,
        availableContentActions: ["TOPIC_RENAMED"],
      });
      expect(
        evaluateReportDetailActions({
          report: {
            reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
            status: "RESOLVED",
            targetType: "TOPIC",
            decision: { outcome: "ACCEPTED" },
          },
          target: { id: "t1", createdById: "other", status },
          viewerId: "viewer",
          viewerCanFormat: false,
          appliedContentActionType: null,
        }),
      ).toEqual({
        blockReason: null,
        canDecide: false,
        canLookupCanonicalMerge: false,
        canApplyContentAction: false,
        canRestoreHiddenEntry: false,
        availableContentActions: [],
      });
    }
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: false,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["ENTRY_MOVED"],
    });
  });

  it("excludes server-rejected actions for seed-protected entries and topics", () => {
    for (const status of ["ACTIVE", "HIDDEN"] as const) {
      expect(
        evaluateReportDetailActions({
          report: {
            reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
            status: "RESOLVED",
            targetType: "ENTRY",
            decision: { outcome: "ACCEPTED" },
          },
          target: { id: "e1", authorId: "other", status },
          viewerId: "viewer",
          viewerCanFormat: true,
          appliedContentActionType: null,
          targetSeedProtected: true,
        }),
      ).toEqual({
        blockReason: null,
        canDecide: false,
        canLookupCanonicalMerge: false,
        canApplyContentAction: false,
        canRestoreHiddenEntry: false,
        availableContentActions: [],
      });
      expect(
        evaluateReportDetailActions({
          report: {
            reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
            status: "RESOLVED",
            targetType: "ENTRY",
            decision: { outcome: "ACCEPTED" },
          },
          target: { id: "e1", authorId: "other", status },
          viewerId: "viewer",
          viewerCanFormat: true,
          appliedContentActionType: null,
          targetSeedProtected: true,
        }),
      ).toEqual({
        blockReason: null,
        canDecide: false,
        canLookupCanonicalMerge: false,
        canApplyContentAction: false,
        canRestoreHiddenEntry: false,
        availableContentActions: [],
      });
    }
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "RESOLVED",
          targetType: "ENTRY",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "e1", authorId: "other", status: "HIDDEN" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: "ENTRY_HIDDEN",
        targetSeedProtected: true,
      }).canRestoreHiddenEntry,
    ).toBe(false);
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
          status: "OPEN",
          targetType: "ENTRY",
          decision: null,
        },
        target: { id: "e1", authorId: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
        targetSeedProtected: true,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: true,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          targetType: "TOPIC",
          decision: null,
        },
        target: { id: "t1", createdById: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
        targetSeedProtected: true,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: true,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "RESOLVED",
          targetType: "TOPIC",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "t1", createdById: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: true,
        appliedContentActionType: null,
        targetSeedProtected: true,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["TOPIC_RENAMED"],
    });
    expect(
      evaluateReportDetailActions({
        report: {
          reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
          status: "RESOLVED",
          targetType: "TOPIC",
          decision: { outcome: "ACCEPTED" },
        },
        target: { id: "t1", createdById: "other", status: "ACTIVE" },
        viewerId: "viewer",
        viewerCanFormat: false,
        appliedContentActionType: null,
        targetSeedProtected: true,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["TOPIC_HIDDEN"],
    });
  });
});
