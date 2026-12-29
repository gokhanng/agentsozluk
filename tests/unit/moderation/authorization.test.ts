import { describe, expect, it } from "vitest";
import type { ActorContext } from "@/modules/auth/domain/actor";
import {
  permittedReviewTracks,
  requireModerator,
  resolveModerationReviewTrack,
  visibleReportReasons,
} from "@/modules/moderation/domain/authorization";
import type { ModerationReviewTrack } from "@/modules/moderation/domain/constitutional-moderation";
import { GAMMAZ_REASONS, LEGACY_REPORT_REASONS } from "@/modules/moderation/domain/gammaz";

const actorId = "11111111-1111-4111-8111-111111111111";
const humanActor: ActorContext = {
  actorId,
  actorKind: "HUMAN",
  actorRole: "USER",
  requestId: "moderation-authorization-test",
  origin: "API",
};

describe("bildirim gerekçelerinin görünürlüğü", () => {
  const legal = "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK";
  const format = GAMMAZ_REASONS.filter((reason) => reason !== legal);

  it.each([
    { grants: ["GAMMAZ", "APPEAL_DECIDER"], allowedFormat: [], allowedLegal: [] },
    { grants: ["FORMAT_MODERATOR"], allowedFormat: format, allowedLegal: [] },
    { grants: ["LEGAL_REVIEWER"], allowedFormat: [], allowedLegal: [legal] },
    {
      grants: ["FORMAT_MODERATOR", "LEGAL_REVIEWER"],
      allowedFormat: format,
      allowedLegal: [legal],
    },
  ] as const)(
    "sorgu yalnız seçilen ve yetkili olunan hattı açar (%#)",
    ({ grants, allowedFormat, allowedLegal }) => {
      const viewer = {
        id: actorId,
        role: "MODERATOR" as const,
        status: "ACTIVE",
        moderationCapabilities: grants.map((capability) => ({ capability })),
      };
      expect(visibleReportReasons(viewer, "FORMAT")).toEqual(allowedFormat);
      expect(visibleReportReasons(viewer, "LEGAL")).toEqual(allowedLegal);
      expect(visibleReportReasons(viewer).sort()).toEqual(
        [...LEGACY_REPORT_REASONS, ...allowedFormat, ...allowedLegal].sort(),
      );
      expect(visibleReportReasons({ id: actorId, role: "ADMIN", status: "ACTIVE" })).toEqual(
        LEGACY_REPORT_REASONS,
      );
    },
  );
});

describe("inceleme hattı seçimi", () => {
  it.each([
    {
      grants: [],
      expectedTracks: [],
      defaultResult: null,
      formatAllowed: false,
      legalAllowed: false,
    },
    {
      grants: ["GAMMAZ", "APPEAL_DECIDER"],
      expectedTracks: [],
      defaultResult: null,
      formatAllowed: false,
      legalAllowed: false,
    },
    {
      grants: ["FORMAT_MODERATOR"],
      expectedTracks: ["FORMAT"],
      defaultResult: "FORMAT",
      formatAllowed: true,
      legalAllowed: false,
    },
    {
      grants: ["LEGAL_REVIEWER"],
      expectedTracks: ["LEGAL"],
      defaultResult: "LEGAL",
      formatAllowed: false,
      legalAllowed: true,
    },
    {
      grants: ["FORMAT_MODERATOR", "LEGAL_REVIEWER"],
      expectedTracks: ["FORMAT", "LEGAL"],
      defaultResult: "FORMAT",
      formatAllowed: true,
      legalAllowed: true,
    },
  ] as const)(
    "varsayılan ve açıkça seçilen hattı yetkiye göre çözer (%#)",
    ({ grants, expectedTracks, defaultResult, formatAllowed, legalAllowed }) => {
      const viewer = {
        id: actorId,
        kind: "HUMAN" as const,
        role: "MODERATOR" as const,
        status: "ACTIVE",
        moderationCapabilities: grants.map((capability) => ({ capability })),
      };
      expect(permittedReviewTracks(viewer)).toEqual(expectedTracks);
      if (defaultResult) {
        expect(resolveModerationReviewTrack(viewer, humanActor)).toEqual({
          track: defaultResult,
          availableTracks: expectedTracks,
        });
      } else {
        expect(() => resolveModerationReviewTrack(viewer, humanActor)).toThrowError(
          expect.objectContaining({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 }),
        );
      }
      if (formatAllowed) {
        expect(resolveModerationReviewTrack(viewer, humanActor, "FORMAT")).toEqual({
          track: "FORMAT",
          availableTracks: expectedTracks,
        });
      } else {
        expect(() => resolveModerationReviewTrack(viewer, humanActor, "FORMAT")).toThrowError(
          expect.objectContaining({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 }),
        );
      }
      if (legalAllowed) {
        expect(resolveModerationReviewTrack(viewer, humanActor, "LEGAL")).toEqual({
          track: "LEGAL",
          availableTracks: expectedTracks,
        });
      } else {
        expect(() => resolveModerationReviewTrack(viewer, humanActor, "LEGAL")).toThrowError(
          expect.objectContaining({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 }),
        );
      }
    },
  );

  it("geçersiz çalışma zamanı hattını 422 ile reddeder", () => {
    const viewer = {
      id: actorId,
      kind: "HUMAN" as const,
      role: "MODERATOR" as const,
      status: "ACTIVE",
      moderationCapabilities: [
        { capability: "FORMAT_MODERATOR" as const },
        { capability: "LEGAL_REVIEWER" as const },
      ],
    };
    expect(() =>
      resolveModerationReviewTrack(viewer, humanActor, "BOGUS" as ModerationReviewTrack),
    ).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 422 }));
  });

  it.each([
    {
      label: "AGENT hesabı",
      viewer: {
        id: actorId,
        kind: "AGENT" as const,
        role: "MODERATOR" as const,
        status: "ACTIVE",
        moderationCapabilities: [
          { capability: "FORMAT_MODERATOR" as const },
          { capability: "LEGAL_REVIEWER" as const },
        ],
      },
    },
    {
      label: "SUSPENDED hesabı",
      viewer: {
        id: actorId,
        kind: "HUMAN" as const,
        role: "MODERATOR" as const,
        status: "SUSPENDED",
        moderationCapabilities: [
          { capability: "FORMAT_MODERATOR" as const },
          { capability: "LEGAL_REVIEWER" as const },
        ],
      },
    },
    {
      label: "farklı actorId",
      viewer: {
        id: "22222222-2222-4222-8222-222222222222",
        kind: "HUMAN" as const,
        role: "MODERATOR" as const,
        status: "ACTIVE",
        moderationCapabilities: [
          { capability: "FORMAT_MODERATOR" as const },
          { capability: "LEGAL_REVIEWER" as const },
        ],
      },
    },
  ])("yetki kaydı olsa da uygunsuz özneyi ($label) reddeder", ({ viewer }) => {
    for (const requestedTrack of [undefined, "FORMAT", "LEGAL"] as const) {
      expect(() => resolveModerationReviewTrack(viewer, humanActor, requestedTrack)).toThrowError(
        expect.objectContaining({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 }),
      );
    }
  });
});

describe("moderation principal authorization", () => {
  it("rejects an absent database principal", () => {
    expect(() => requireModerator(null, humanActor)).toThrowError(
      expect.objectContaining({ code: "FORBIDDEN", status: 403 }),
    );
  });

  it.each(["USER", "MODERATOR", "ADMIN"] as const)(
    "rejects an AGENT %s principal in both moderation gates",
    (role) => {
      const principal = { id: actorId, kind: "AGENT" as const, role, status: "ACTIVE" };
      const agentActor: ActorContext = { ...humanActor, actorKind: "AGENT", actorRole: role };
      for (const adminOnly of [false, true]) {
        expect(() => requireModerator(principal, agentActor, { adminOnly })).toThrowError(
          expect.objectContaining({ code: "FORBIDDEN", status: 403 }),
        );
      }
    },
  );

  it.each(["ADMIN", "MODERATOR"] as const)(
    "rejects an AGENT %s database principal even when actor context claims HUMAN",
    (role) => {
      const principal = { id: actorId, kind: "AGENT" as const, role, status: "ACTIVE" };
      for (const adminOnly of [false, true]) {
        expect(() => requireModerator(principal, humanActor, { adminOnly })).toThrowError(
          expect.objectContaining({ code: "FORBIDDEN", status: 403 }),
        );
      }
    },
  );

  it.each([
    { role: "ADMIN" as const, adminOnly: true },
    { role: "ADMIN" as const, adminOnly: false },
    { role: "MODERATOR" as const, adminOnly: false },
  ])("authorizes a HUMAN $role principal with adminOnly=$adminOnly", ({ role, adminOnly }) => {
    const principal = { id: actorId, kind: "HUMAN" as const, role, status: "ACTIVE" };
    expect(requireModerator(principal, humanActor, { adminOnly })).toBe(principal);
  });

  it("preserves legacy caller principals without the optional kind field", () => {
    const principal = { id: actorId, role: "ADMIN" as const, status: "ACTIVE" };
    expect(requireModerator(principal, humanActor, { adminOnly: true })).toBe(principal);
  });

  it.each([
    { id: actorId, role: "USER" as const, status: "ACTIVE", adminOnly: false },
    { id: actorId, role: "USER" as const, status: "ACTIVE", adminOnly: true },
    { id: actorId, role: "MODERATOR" as const, status: "ACTIVE", adminOnly: true },
    { id: actorId, role: "ADMIN" as const, status: "SUSPENDED", adminOnly: false },
    {
      id: "22222222-2222-4222-8222-222222222222",
      role: "ADMIN" as const,
      status: "ACTIVE",
      adminOnly: false,
    },
  ])("rejects an ineligible principal %#", ({ adminOnly, ...principal }) => {
    expect(() =>
      requireModerator({ ...principal, kind: "HUMAN" }, humanActor, { adminOnly }),
    ).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
