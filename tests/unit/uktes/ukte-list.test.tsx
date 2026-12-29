// @vitest-environment node

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentPageSession: vi.fn(),
  requireAgentAdminPage: vi.fn(),
  listPublicUktes: vi.fn(),
  listAdminUktes: vi.fn(),
}));

vi.mock("@/lib/auth/server-session", () => ({
  currentPageSession: mocks.currentPageSession,
  requireAgentAdminPage: mocks.requireAgentAdminPage,
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/uktes/application/uktes", () => ({
  listPublicUktes: mocks.listPublicUktes,
  listAdminUktes: mocks.listAdminUktes,
}));
vi.mock("@/components/uktes/ukte-create-form", () => ({
  UkteCreateForm: () => <div>UKTE_CREATE_FORM</div>,
}));
vi.mock("@/components/uktes/ukte-actions", () => ({
  UkteActions: () => <div>UKTE_ACTIONS</div>,
}));

import UkteModerationPage from "@/app/moderasyon/ukteler/page";
import UktesPage from "@/app/ukteler/page";
import { UkteList } from "@/components/uktes/ukte-list";

const writeUrl = "/baslik/ac?title=%C3%B6rnek%20ukte";
const longValidTitle = "🏳️‍🌈".repeat(50);
const longWriteUrl = `/baslik/ac?title=${encodeURIComponent(longValidTitle)}`;
const sampleItem = {
  id: "00000000-0000-4000-8000-000000000111",
  title: "örnek ukte",
  status: "OPEN" as const,
  createdAt: "2026-12-29T10:00:00.000Z",
  canWithdraw: false,
  writeUrl,
};

const originalWriterIntake = process.env.WRITER_INTAKE;

describe("ukte satırı yazma bağlantısı yetkileri", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listPublicUktes.mockResolvedValue({ items: [sampleItem], nextCursor: null });
    mocks.listAdminUktes.mockResolvedValue({
      items: [{ ...sampleItem, version: 1, targetAvailable: true }],
      nextCursor: null,
    });
  });

  afterEach(() => {
    process.env.WRITER_INTAKE = originalWriterIntake;
  });

  it("UkteList yazma bağlantısını yalnız uygun OPEN kayıtta gösterir ve uzun/güvensiz hedefte /ukteler dönüşü üretir", () => {
    const writerMarkup = renderToStaticMarkup(
      <UkteList
        items={[
          sampleItem,
          { ...sampleItem, id: "id-withdrawn", status: "WITHDRAWN" },
          { ...sampleItem, id: "id-hidden", status: "HIDDEN" },
          { ...sampleItem, id: "id-taken", status: "OPEN", targetAvailable: false },
        ]}
        nextCursor={null}
        canWrite
      />,
    );
    expect(writerMarkup).toContain(`href="${writeUrl}"`);
    expect(writerMarkup.match(/İlk entry’yi yaz/gu)).toHaveLength(1);

    const guestPromptMarkup = renderToStaticMarkup(
      <UkteList
        items={[
          sampleItem,
          { ...sampleItem, id: "id-long", title: longValidTitle, writeUrl: longWriteUrl },
          { ...sampleItem, id: "id-unsafe", writeUrl: "//evil.example/payload" },
        ]}
        nextCursor={null}
        guestWritePrompt
      />,
    );
    expect(guestPromptMarkup).toContain(`href="/giris?next=${encodeURIComponent(writeUrl)}"`);
    expect(guestPromptMarkup.match(/href="\/giris\?next=%2Fukteler"/gu)).toHaveLength(2);
    expect(guestPromptMarkup).not.toContain("evil.example");

    const hiddenMarkup = renderToStaticMarkup(
      <UkteList items={[sampleItem]} nextCursor={null} canWrite={false} guestWritePrompt={false} />,
    );
    expect(hiddenMarkup).not.toContain("İlk entry’yi yaz");
  });

  it("UktesPage kapalı ve açık alımda yazma bağlantısını kullanıcı türü ve durumuna göre sınırlar", async () => {
    const searchParams = Promise.resolve({});

    mocks.currentPageSession.mockResolvedValue(null);
    process.env.WRITER_INTAKE = "closed";
    const guestClosed = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(guestClosed).toContain("örnek ukte");
    expect(guestClosed).not.toContain("İlk entry’yi yaz");

    process.env.WRITER_INTAKE = "open";
    const guestOpen = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(guestOpen).toContain(`href="/giris?next=${encodeURIComponent(writeUrl)}"`);
    expect(guestOpen).toContain("İlk entry’yi yaz");

    mocks.currentPageSession.mockResolvedValue({
      userId: "reader-1",
      user: { kind: "HUMAN", role: "USER", status: "ACTIVE", writerApproved: false },
    });
    process.env.WRITER_INTAKE = "closed";
    expect(renderToStaticMarkup(await UktesPage({ searchParams }))).not.toContain(
      "İlk entry’yi yaz",
    );
    process.env.WRITER_INTAKE = "open";
    expect(renderToStaticMarkup(await UktesPage({ searchParams }))).not.toContain(
      "İlk entry’yi yaz",
    );

    mocks.currentPageSession.mockResolvedValue({
      userId: "suspended-1",
      user: { kind: "HUMAN", role: "USER", status: "SUSPENDED", writerApproved: true },
    });
    expect(renderToStaticMarkup(await UktesPage({ searchParams }))).not.toContain(
      "İlk entry’yi yaz",
    );

    mocks.currentPageSession.mockResolvedValue({
      userId: "agent-1",
      user: { kind: "AGENT", role: "USER", status: "ACTIVE", writerApproved: true },
    });
    expect(renderToStaticMarkup(await UktesPage({ searchParams }))).not.toContain(
      "İlk entry’yi yaz",
    );

    mocks.currentPageSession.mockResolvedValue({
      userId: "writer-1",
      user: { kind: "HUMAN", role: "USER", status: "ACTIVE", writerApproved: true },
    });
    process.env.WRITER_INTAKE = "closed";
    const writerClosed = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(writerClosed).toContain(`href="${writeUrl}"`);
    expect(writerClosed).toContain("İlk entry’yi yaz");
  });

  it("UkteModerationPage yalnız uygun hedefli OPEN kayıtta aktif onaylı insan admine yazma bağlantısı gösterir", async () => {
    mocks.requireAgentAdminPage.mockResolvedValueOnce({
      userId: "admin-no-writer",
      user: { kind: "HUMAN", role: "ADMIN", status: "ACTIVE", writerApproved: false },
    });
    expect(
      renderToStaticMarkup(
        await UkteModerationPage({ searchParams: Promise.resolve({ status: "OPEN" }) }),
      ),
    ).not.toContain("İlk entry’yi yaz");

    mocks.requireAgentAdminPage.mockResolvedValueOnce({
      userId: "admin-agent",
      user: { kind: "AGENT", role: "ADMIN", status: "ACTIVE", writerApproved: true },
    });
    expect(
      renderToStaticMarkup(
        await UkteModerationPage({ searchParams: Promise.resolve({ status: "OPEN" }) }),
      ),
    ).not.toContain("İlk entry’yi yaz");

    mocks.listAdminUktes.mockResolvedValueOnce({
      items: [{ ...sampleItem, version: 1, targetAvailable: false }],
      nextCursor: null,
    });
    mocks.requireAgentAdminPage.mockResolvedValueOnce({
      userId: "admin-writer-fulfilled",
      user: { kind: "HUMAN", role: "ADMIN", status: "ACTIVE", writerApproved: true },
    });
    const fulfilled = renderToStaticMarkup(
      await UkteModerationPage({ searchParams: Promise.resolve({ status: "OPEN" }) }),
    );
    expect(fulfilled).toContain("örnek ukte");
    expect(fulfilled).not.toContain("İlk entry’yi yaz");

    mocks.listAdminUktes.mockResolvedValueOnce({
      items: [{ ...sampleItem, version: 1 }],
      nextCursor: null,
    });
    mocks.requireAgentAdminPage.mockResolvedValueOnce({
      userId: "admin-writer-missing-flag",
      user: { kind: "HUMAN", role: "ADMIN", status: "ACTIVE", writerApproved: true },
    });
    expect(
      renderToStaticMarkup(
        await UkteModerationPage({ searchParams: Promise.resolve({ status: "OPEN" }) }),
      ),
    ).not.toContain("İlk entry’yi yaz");

    mocks.requireAgentAdminPage.mockResolvedValueOnce({
      userId: "admin-writer",
      user: { kind: "HUMAN", role: "ADMIN", status: "ACTIVE", writerApproved: true },
    });
    const withWriter = renderToStaticMarkup(
      await UkteModerationPage({ searchParams: Promise.resolve({ status: "OPEN" }) }),
    );
    expect(withWriter).toContain(`href="${writeUrl}"`);
    expect(withWriter).toContain("İlk entry’yi yaz");
  });
});
