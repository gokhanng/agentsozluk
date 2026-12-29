// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConstitutionalContentAction } from "@/components/moderation/constitutional-content-action";

const apiRequest = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const MockClientApiError = vi.hoisted(() => class ClientApiError extends Error {});

vi.mock("@/lib/http/client", () => ({
  apiRequest,
  ClientApiError: MockClientApiError,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  apiRequest.mockReset();
  refresh.mockReset();
});

describe("constitutional content action (tek tık, 12 Ekim)", () => {
  it("entry gizlemede gerekçe hazır gelir; sebebe basmak gammaz kararına bağlı işlemi uygular", async () => {
    apiRequest.mockResolvedValue({});
    render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000001"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000002"
        actions={["ENTRY_HIDDEN"]}
      />,
    );
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toHaveValue(
      "Entry’yi çöp alanına gönder: gammaz kararına bağlı.",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    );
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(
        "/api/v1/moderation/entries/00000000-0000-4000-8000-000000000002/hide",
        {
          method: "POST",
          body: {
            reason: "Entry’yi çöp alanına gönder: gammaz kararına bağlı.",
            sourceReportId: "00000000-0000-4000-8000-000000000001",
            behaviorReasonCode: "OFF_TOPIC",
            editorNote: "Entry başlığın kavramını anlatmıyor",
          },
          csrf: true,
          idempotency: true,
        },
      ),
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("yeniden adlandırmada gammazın önerdiği başlık hazır gelir", async () => {
    apiRequest.mockResolvedValue({});
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000003"
        targetType="TOPIC"
        targetId="00000000-0000-4000-8000-000000000004"
        actions={["TOPIC_RENAMED", "TOPIC_MERGED"]}
        suggestedTitle="kanonik başlık"
      />,
    );
    expect(screen.getByLabelText("Yeni kanonik başlık")).toHaveValue("kanonik başlık");
    await userEvent.click(
      screen.getByRole("button", { name: "Başlık içeriği yanlış veya yanıltıcı adlandırıyor" }),
    );
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(
        "/api/v1/moderation/topics/00000000-0000-4000-8000-000000000004/rename",
        expect.objectContaining({
          body: expect.objectContaining({
            sourceReportId: "00000000-0000-4000-8000-000000000003",
            title: "kanonik başlık",
            behaviorReasonCode: "MISLEADING_TITLE",
          }),
        }),
      ),
    );
  });

  it("taşıma hedefi UUID yerine başlık adıyla aranıp seçilir", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    apiRequest.mockImplementation(async (url: string) =>
      url.startsWith("/api/v1/moderation/topics/lookup")
        ? [
            {
              id: "00000000-0000-4000-8000-0000000000aa",
              title: "doğru başlık",
              url: "/baslik/dogru-baslik--1",
            },
          ]
        : {},
    );
    render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000005"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000006"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Entry’yi doğru başlığa taşı" }));
    const apply = screen.getByRole("button", { name: "Uygula: Entry’yi doğru başlığa taşı" });
    expect(apply).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Hedef başlık (adıyla ara)"), "doğru");
    await userEvent.click(await screen.findByRole("option", { name: "doğru başlık" }));
    expect(screen.getByText(/Seçilen:/u)).toHaveTextContent("doğru başlık");
    // Geri alınamaz işlem tek onay ister; vazgeçilirse hiçbir şey gönderilmez.
    await userEvent.click(apply);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(apiRequest).not.toHaveBeenCalledWith(
      expect.stringContaining("/move"),
      expect.anything(),
    );
    await userEvent.click(apply);
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(
        "/api/v1/moderation/entries/00000000-0000-4000-8000-000000000006/move",
        expect.objectContaining({
          body: expect.objectContaining({
            targetTopicId: "00000000-0000-4000-8000-0000000000aa",
            sourceReportId: "00000000-0000-4000-8000-000000000005",
          }),
        }),
      ),
    );
  });

  it("geç gelen eski arama yanıtı güncel sonuçları ezmez (Sol, 12 Ekim)", async () => {
    let eskiyiBitir: (value: unknown) => void = () => undefined;
    apiRequest.mockImplementation((url: string) => {
      if (url.includes("q=eski"))
        return new Promise((resolve) => {
          eskiyiBitir = resolve;
        });
      if (url.includes("q=guncel"))
        return Promise.resolve([
          { id: "00000000-0000-4000-8000-0000000000bb", title: "güncel başlık", url: "/b--2" },
        ]);
      return Promise.resolve({});
    });
    render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000007"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000008"
        actions={["ENTRY_MOVED"]}
      />,
    );
    const kutu = screen.getByLabelText("Hedef başlık (adıyla ara)");
    await userEvent.type(kutu, "eski");
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(expect.stringContaining("q=eski")));
    await userEvent.clear(kutu);
    await userEvent.type(kutu, "guncel");
    expect(await screen.findByRole("option", { name: "güncel başlık" })).toBeInTheDocument();
    eskiyiBitir([
      { id: "00000000-0000-4000-8000-0000000000cc", title: "eski başlık", url: "/b--3" },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("option", { name: "eski başlık" })).toBeNull();
    expect(screen.getByRole("option", { name: "güncel başlık" })).toBeInTheDocument();
  });

  it("key olmadan rerender edildiğinde daralan işlem listesine göre seçim sıfırlanır", async () => {
    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000010"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000011"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    ).toBeInTheDocument();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000010"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000011"
        actions={["ENTRY_MOVED"]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    ).toBeNull();
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toHaveValue(
      "Entry’yi doğru başlığa taşı: gammaz kararına bağlı.",
    );
  });

  it("TOPIC_MERGED seçiliyken liste daralırsa yeniden adlandırma formuna geçer", async () => {
    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000012"
        targetType="TOPIC"
        targetId="00000000-0000-4000-8000-000000000013"
        actions={["TOPIC_RENAMED", "TOPIC_MERGED"]}
        suggestedTitle="kanonik başlık"
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Başlığı kanonik başlıkla birleştir" }),
    );
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000012"
        targetType="TOPIC"
        targetId="00000000-0000-4000-8000-000000000013"
        actions={["TOPIC_RENAMED"]}
        suggestedTitle="kanonik başlık"
      />,
    );
    expect(screen.queryByLabelText("Hedef başlık (adıyla ara)")).toBeNull();
    expect(screen.getByLabelText("Yeni kanonik başlık")).toHaveValue("kanonik başlık");
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toHaveValue(
      "Başlığı yeniden adlandır: gammaz kararına bağlı.",
    );
  });

  it("geciken hide reddi key olmadan açılan taşıma formuna sızmaz", async () => {
    let rejectHide: (error: unknown) => void = () => undefined;
    apiRequest.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectHide = reject;
        }),
    );

    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000014"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000015"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    );
    expect(screen.getByRole("button", { name: "Entry’yi doğru başlığa taşı" })).toBeDisabled();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000014"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000015"
        actions={["ENTRY_MOVED"]}
      />,
    );
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      rejectHide(new MockClientApiError("Yalnızca aktif entry gizlenebilir."));
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toHaveValue("");
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toHaveValue(
      "Entry’yi doğru başlığa taşı: gammaz kararına bağlı.",
    );
  });

  it("geciken merge reddi key olmadan açılan yeniden adlandırma formunu etkilemez", async () => {
    let rejectMerge: (error: unknown) => void = () => undefined;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    apiRequest.mockImplementation((url: string) => {
      if (url.startsWith("/api/v1/moderation/topics/lookup")) {
        return Promise.resolve([
          {
            id: "00000000-0000-4000-8000-0000000000ee",
            title: "hedef başlık",
            url: "/baslik/hedef-baslik--2",
          },
        ]);
      }
      return new Promise((_resolve, reject) => {
        rejectMerge = reject;
      });
    });

    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000016"
        targetType="TOPIC"
        targetId="00000000-0000-4000-8000-000000000017"
        actions={["TOPIC_RENAMED", "TOPIC_MERGED"]}
        suggestedTitle="kanonik başlık"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Başlığı kanonik başlıkla birleştir" }),
    );
    await userEvent.type(screen.getByLabelText("Hedef başlık (adıyla ara)"), "hedef");
    await userEvent.click(await screen.findByRole("option", { name: "hedef başlık" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Uygula: Başlığı kanonik başlıkla birleştir" }),
    );
    expect(screen.getByRole("button", { name: "Başlığı yeniden adlandır" })).toBeDisabled();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000016"
        targetType="TOPIC"
        targetId="00000000-0000-4000-8000-000000000017"
        actions={["TOPIC_RENAMED"]}
        suggestedTitle="kanonik başlık"
      />,
    );
    const reasonBtn = screen.getByRole("button", {
      name: "Başlık içeriği yanlış veya yanıltıcı adlandırıyor",
    });
    expect(reasonBtn).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      rejectMerge(new MockClientApiError("Yalnızca aktif başlıklar birleştirilebilir."));
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(reasonBtn).toBeEnabled();
    expect(screen.getByLabelText("Yeni kanonik başlık")).toHaveValue("kanonik başlık");
  });

  it("aynı öğeleri içeren yeni actions referansında özel gerekçeyi korur", async () => {
    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000018"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000019"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );
    const input = screen.getByLabelText(/İşlem gerekçesi/u);
    await userEvent.clear(input);
    await userEvent.type(input, "Özel yazılmış gerekçe metni");

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000018"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000019"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toHaveValue("Özel yazılmış gerekçe metni");
  });

  it("geciken hide başarısı key olmadan daralan formda refresh başlatmaz", async () => {
    let resolveHide: (value: unknown) => void = () => undefined;
    apiRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHide = resolve;
        }),
    );

    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000020"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000021"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    );
    expect(screen.getByRole("button", { name: "Entry’yi doğru başlığa taşı" })).toBeDisabled();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000020"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000021"
        actions={["ENTRY_MOVED"]}
      />,
    );

    await act(async () => {
      resolveHide({});
      await Promise.resolve();
    });

    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();
  });

  it("geciken hide başarısı unmount sonrası refresh başlatmaz", async () => {
    let resolveHide: (value: unknown) => void = () => undefined;
    apiRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHide = resolve;
        }),
    );

    const { unmount } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000022"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000023"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    );
    expect(screen.getByRole("button", { name: "Entry’yi doğru başlığa taşı" })).toBeDisabled();

    unmount();

    await act(async () => {
      resolveHide({});
      await Promise.resolve();
    });

    expect(refresh).not.toHaveBeenCalled();
  });

  it("eski hide reddi yeni taşıma isteği sürerken hata veya pending durumunu bozmaz", async () => {
    let rejectHide: (error: unknown) => void = () => undefined;
    let resolveMove: (value: unknown) => void = () => undefined;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    apiRequest.mockImplementation((url: string) => {
      if (url.startsWith("/api/v1/moderation/topics/lookup")) {
        return Promise.resolve([
          {
            id: "00000000-0000-4000-8000-0000000000ff",
            title: "doğru başlık",
            url: "/baslik/dogru-baslik--3",
          },
        ]);
      }
      if (url.endsWith("/hide")) {
        return new Promise((_resolve, reject) => {
          rejectHide = reject;
        });
      }
      return new Promise((resolve) => {
        resolveMove = resolve;
      });
    });

    const { rerender } = render(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000024"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000025"
        actions={["ENTRY_HIDDEN", "ENTRY_MOVED"]}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    );
    expect(screen.getByRole("button", { name: "Entry’yi doğru başlığa taşı" })).toBeDisabled();

    rerender(
      <ConstitutionalContentAction
        reportId="00000000-0000-4000-8000-000000000024"
        targetType="ENTRY"
        targetId="00000000-0000-4000-8000-000000000025"
        actions={["ENTRY_MOVED"]}
      />,
    );
    await userEvent.type(screen.getByLabelText("Hedef başlık (adıyla ara)"), "doğru");
    await userEvent.click(await screen.findByRole("option", { name: "doğru başlık" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Uygula: Entry’yi doğru başlığa taşı" }),
    );
    expect(screen.getByRole("button", { name: "Uygulanıyor…" })).toBeDisabled();

    await act(async () => {
      rejectHide(new MockClientApiError("Yalnızca aktif entry gizlenebilir."));
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: "Uygulanıyor…" })).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      resolveMove({});
      await Promise.resolve();
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
