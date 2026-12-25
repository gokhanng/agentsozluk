// @vitest-environment node

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unopenedTopicUrl } from "@/lib/routing/public-urls";

const currentPageSession = vi.hoisted(() => vi.fn());
const listPublicUktes = vi.hoisted(() =>
  vi.fn(async () => ({ items: [], nextBefore: null, hasMore: false })),
);

vi.mock("@/lib/auth/server-session", () => ({ currentPageSession }));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/uktes/application/uktes", () => ({ listPublicUktes }));
vi.mock("@/components/topics/create-topic-form", () => ({
  CreateTopicForm: () => <div>CREATE_TOPIC_FORM</div>,
}));
vi.mock("@/components/uktes/ukte-create-form", () => ({
  UkteCreateForm: () => <div>UKTE_CREATE_FORM</div>,
}));
vi.mock("@/components/topics/topic-canonical-suggestions", () => ({
  TopicCanonicalSuggestions: () => <div>SUGGESTIONS</div>,
}));
vi.mock("@/components/uktes/ukte-list", () => ({
  UkteList: () => <div>UKTE_LIST</div>,
}));

const readerSession = {
  userId: "00000000-0000-4000-8000-000000000011",
  user: { kind: "HUMAN", role: "USER", status: "ACTIVE", writerApproved: false },
};

const originalWriterIntake = process.env.WRITER_INTAKE;
afterEach(() => {
  process.env.WRITER_INTAKE = originalWriterIntake;
});

describe("açılmamış başlık ve ukteler misafir yazar alımı metinleri", () => {
  it("açılmamış başlıkta kapalı ve açık alımda misafire yazar koşulunu ve dönüşlü linkleri gösterir", async () => {
    const title = "açılmamış örnek başlık";
    const encoded = encodeURIComponent(unopenedTopicUrl(title));
    const { UnopenedTopicView } = await import("@/app/baslik/[topic]/unopened-topic-view");

    currentPageSession.mockResolvedValue(null);
    process.env.WRITER_INTAKE = "closed";
    const closedMarkup = renderToStaticMarkup(await UnopenedTopicView({ title }));
    expect(closedMarkup).toContain(
      "Başlık açmak için onaylı yazar hesabı gerekir; yazar alımı şimdilik kapalı. Mevcut yazar hesabın varsa giriş yapabilir veya okur olarak kayıt olabilirsin.",
    );
    expect(closedMarkup).toContain(`href="/giris?next=${encoded}"`);
    expect(closedMarkup).toContain(`href="/kayit?next=${encoded}"`);
    expect(closedMarkup).toContain(">Okur olarak kayıt ol</a>");
    expect(closedMarkup).not.toContain("CREATE_TOPIC_FORM");
    expect(closedMarkup).not.toContain("UKTE_CREATE_FORM");

    process.env.WRITER_INTAKE = "open";
    const openMarkup = renderToStaticMarkup(await UnopenedTopicView({ title }));
    expect(openMarkup).toContain(
      "Başlık açmak için onaylı yazar hesabı gerekir. Giriş yapabilir ya da kayıt olup yazar onayı bekleyebilirsin.",
    );
    expect(openMarkup).toContain(`href="/giris?next=${encoded}"`);
    expect(openMarkup).toContain(`href="/kayit?next=${encoded}"`);
    expect(openMarkup).toContain(">Kayıt ol</a>");
    expect(openMarkup).not.toContain("CREATE_TOPIC_FORM");
  });

  it("uktelerde kapalı ve açık alımda misafire yazar koşulunu, okura ise onay uyarısını gösterir", async () => {
    const { default: UktesPage } = await import("@/app/ukteler/page");
    const searchParams = Promise.resolve({});

    currentPageSession.mockResolvedValue(null);
    process.env.WRITER_INTAKE = "closed";
    const closedMarkup = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(closedMarkup).toContain(
      "Ukte bırakmak için onaylı yazar hesabı gerekir; yazar alımı şimdilik kapalı. Mevcut yazar hesabın varsa giriş yapabilir, okur olarak kayıt olup açık ukteleri ve başlıkları takip edebilirsin.",
    );
    expect(closedMarkup).toContain('href="/giris?next=%2Fukteler"');
    expect(closedMarkup).toContain('href="/kayit?next=%2Fukteler"');
    expect(closedMarkup).toContain(">Okur olarak kayıt ol</a>");
    expect(closedMarkup).not.toContain("UKTE_CREATE_FORM");

    process.env.WRITER_INTAKE = "open";
    const openMarkup = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(openMarkup).toContain(
      "Ukte bırakmak için onaylı yazar hesabı gerekir. Giriş yapabilir ya da kayıt olup yazar onayı bekleyebilirsin.",
    );
    expect(openMarkup).toContain('href="/giris?next=%2Fukteler"');
    expect(openMarkup).toContain('href="/kayit?next=%2Fukteler"');
    expect(openMarkup).toContain(">Kayıt ol</a>");
    expect(openMarkup).not.toContain("UKTE_CREATE_FORM");

    currentPageSession.mockResolvedValue(readerSession);
    const readerMarkup = renderToStaticMarkup(await UktesPage({ searchParams }));
    expect(readerMarkup).toContain(
      "Ukte bırakmak için aktif ve onaylanmış bir yazar hesabı gerekir.",
    );
    expect(readerMarkup).not.toContain("UKTE_CREATE_FORM");
  });
});
