// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const APP_URL = "https://ornek.test";

const mocks = vi.hoisted(() => ({
  currentPageSession: vi.fn(),
  getEntryByPublicId: vi.fn(),
  getEntryTopicPage: vi.fn(),
  getEntryContentDates: vi.fn(),
  getEntryIndexingDecision: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  permanentRedirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/components/entries/entry-preview", () => ({ EntryPreview: () => null }));
vi.mock("@/config/env", () => ({ getEnvironment: () => ({ APP_URL }) }));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/auth/server-session", () => ({ currentPageSession: mocks.currentPageSession }));
vi.mock("@/modules/entries/application/entries", () => ({
  getEntry: vi.fn(),
  getEntryByPublicId: mocks.getEntryByPublicId,
  getEntryReferenceIndex: async () => new Map(),
  getEntrySourceLinks: async () => new Map(),
  getEntryTopicPage: mocks.getEntryTopicPage,
}));
vi.mock("@/modules/indexing", () => ({
  getEntryContentDates: mocks.getEntryContentDates,
  getEntryIndexingDecision: mocks.getEntryIndexingDecision,
}));
vi.mock("@/modules/interactions/application/interactions", () => ({
  getViewerEntryStates: async () => [[], []],
}));
vi.mock("@/modules/moderation/application/capabilities", () => ({
  userHasModerationCapability: async () => false,
}));

import EntryPage, { generateMetadata } from "@/app/entry/[id]/page";

function entryFixture(topic: { slug: string; publicId: number }, entryPublicId: number) {
  return {
    id: `00000000-0000-4000-8000-000000000${entryPublicId}`,
    publicId: entryPublicId,
    topicId: `00000000-0000-4000-8000-0000000000${topic.publicId}`,
    authorId: "00000000-0000-4000-8000-000000000002",
    status: "ACTIVE" as const,
    origin: "HUMAN" as const,
    body: "Entry gövdesi.",
    createdAt: new Date("2026-10-18T10:00:00.000Z"),
    topic: {
      id: `00000000-0000-4000-8000-0000000000${topic.publicId}`,
      publicId: topic.publicId,
      slug: topic.slug,
      title: `Başlık ${topic.publicId}`,
    },
    author: {
      id: "00000000-0000-4000-8000-000000000002",
      username: "yazar",
      displayName: "Yazar",
    },
  };
}

describe("entry sayfası JSON-LD ve canonical (kohort kapalı)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentPageSession.mockResolvedValue(null);
    mocks.getEntryTopicPage.mockResolvedValue(2);
    mocks.getEntryIndexingDecision.mockResolvedValue({ index: true, follow: true });
    mocks.getEntryContentDates.mockImplementation(
      async (_client: unknown, entries: Array<{ id: string; createdAt: Date }>) =>
        new Map(entries.map((entry) => [entry.id, entry.createdAt])),
    );
  });

  afterEach(cleanup);

  for (const scenario of [
    { label: "çift başlık", topic: { slug: "cift-baslik", publicId: 42 }, entryPublicId: 501 },
    { label: "tek başlık", topic: { slug: "tek-baslik", publicId: 41 }, entryPublicId: 502 },
  ]) {
    it(`${scenario.label} için JSON-LD /entry/N verir, canonical ve okur bağlantısını korur`, async () => {
      const entry = entryFixture(scenario.topic, scenario.entryPublicId);
      mocks.getEntryByPublicId.mockResolvedValue(entry);

      const { container } = render(
        await EntryPage({ params: Promise.resolve({ id: String(scenario.entryPublicId) }) }),
      );

      // Kohort kapalıyken render aşamasında başlık sayfa numarası gereksiz yere hesaplanmaz.
      expect(mocks.getEntryTopicPage).not.toHaveBeenCalled();

      const script = container.querySelector('script[type="application/ld+json"]');
      expect(script?.textContent).toBeTruthy();
      const jsonLd = JSON.parse(script!.textContent!) as { "@id": string; url: string };
      const expectedEntryUrl = `${APP_URL}/entry/${scenario.entryPublicId}`;
      expect(jsonLd["@id"]).toBe(expectedEntryUrl);
      expect(jsonLd.url).toBe(expectedEntryUrl);
      expect(jsonLd.url).not.toContain("#entry-");

      const readerLink = container.querySelector("a");
      expect(readerLink?.getAttribute("href")).toBe(
        `/baslik/${scenario.topic.slug}--${scenario.topic.publicId}#entry-${scenario.entryPublicId}`,
      );

      const metadata = await generateMetadata({
        params: Promise.resolve({ id: String(scenario.entryPublicId) }),
      });
      expect(mocks.getEntryTopicPage).toHaveBeenCalledTimes(1);
      expect(metadata.alternates?.canonical).toBe(
        `/baslik/${scenario.topic.slug}--${scenario.topic.publicId}?page=2`,
      );
    });
  }
});
