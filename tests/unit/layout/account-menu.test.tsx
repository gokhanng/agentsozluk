// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AccountMenu } from "@/components/layout/account-menu";
import { shellViewerFromSession } from "@/lib/auth/viewer";

describe("account menu", () => {
  afterEach(cleanup);

  it("hesabı yalnız ikonla gösterir, kimliği menüye taşır", () => {
    render(
      <AccountMenu
        viewer={{
          username: "uzunkullaniciadi",
          displayName: "Oldukça Uzun Görünen Kullanıcı Adı",
          role: "ADMIN",
        }}
      />,
    );

    /*
      Görünen ad 2026-08-21'de header'dan kaldırıldı: sayfanın en az kullanılan
      kontrolüne 120px'e kadar yer veriyordu ve üretilmiş adlarda gürültüye dönüşüyordu.
      İki benchmark da hesabı adla göstermiyor. Kimlik menünün ilk satırında duruyor.
    */
    const trigger = screen.getByRole("button", { name: "Hesap menüsünü aç" });
    /*
      `.icon-button` ZORUNLU: ortalamayı o yapıyor (`grid place-items-center`),
      `-boxed` yalnız kutuyu ekliyor. Bu sınıf düşünce ikon kutunun soluna
      yapışmıştı — canlıda ölçüldü: sol boşluk 1px, sağ boşluk 20px.
      `size-11` yanındaki tema düğmesiyle aynı; ikisi başlıkta yan yana duruyor.
    */
    expect(trigger).toHaveClass("icon-button", "icon-button-boxed", "size-11");
    expect(screen.queryByText("Oldukça Uzun Görünen Kullanıcı Adı")).not.toBeInTheDocument();
  });

  /**
   * "Çıkış yap" bir `DropdownMenu.Item asChild` içinde NATIVE `<button disabled>`;
   * Radix o niteliği görmediği için `data-disabled` bırakmıyor. `.menu-item` yalnız
   * `[data-disabled]`i temizlediğinden düğme istek uçarken hâlâ işaretçi imleci ve
   * hover örtüsü gösteriyordu. Aile artık iki kapıyı da kapatıyor.
   */
  it("devre dışı menü öğesini hem Radix hem native kapıdan sessizleştirir", () => {
    const css = readFileSync("src/app/globals.css", "utf8");

    expect(css).toContain(".menu-item[data-disabled],\n  .menu-item:disabled {");
    // Hover örtüsü devre dışı öğede hiç binmiyor.
    expect(css).toContain(".menu-item:hover:not(:disabled),");
  });

  it("Yeni başlık aç öğesini yalnız yazma yetkisi olan kullanıcıya gösterir", async () => {
    const user = userEvent.setup();
    render(
      <AccountMenu
        viewer={{ username: "yazar", displayName: "Onaylı Yazar", role: "USER", canWrite: true }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Hesap menüsünü aç" }));
    expect(screen.getByRole("menuitem", { name: "Yeni başlık aç" })).toHaveAttribute(
      "href",
      "/baslik/ac",
    );
  });

  it("canWrite false veya verilmemişken Yeni başlık aç öğesini gizler ve kişisel listeleri korur", async () => {
    const user = userEvent.setup();
    const first = render(
      <AccountMenu
        viewer={{ username: "okur", displayName: "Sade Okur", role: "USER", canWrite: false }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Hesap menüsünü aç" }));
    expect(screen.queryByRole("menuitem", { name: "Yeni başlık aç" })).not.toBeInTheDocument();
    for (const label of [
      "Favoriler",
      "Takip edilen başlıklar",
      "Takip edilen yazarlar",
      "Oylarım",
      "Entry çöp kutusu",
    ]) {
      expect(screen.getByRole("menuitem", { name: label })).toBeVisible();
    }
    first.unmount();

    render(<AccountMenu viewer={{ username: "varsayilan", displayName: "Okur", role: "USER" }} />);
    await user.click(screen.getByRole("button", { name: "Hesap menüsünü aç" }));
    expect(screen.queryByRole("menuitem", { name: "Yeni başlık aç" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Favoriler" })).toBeVisible();
  });

  it("shellViewerFromSession ile yalnız aktif ve onaylı insan kullanıcıya yazma öğesi açar", async () => {
    expect(shellViewerFromSession(null)).toBeNull();
    const user = userEvent.setup();
    const cases = [
      {
        session: {
          user: {
            username: "yazar",
            displayName: "Aktif Yazar",
            role: "USER" as const,
            kind: "HUMAN" as const,
            status: "ACTIVE" as const,
            writerApproved: true,
          },
        },
        expectedCanWrite: true,
      },
      {
        session: {
          user: {
            username: "okur",
            displayName: "Onaysız Okur",
            role: "USER" as const,
            kind: "HUMAN" as const,
            status: "ACTIVE" as const,
            writerApproved: false,
          },
        },
        expectedCanWrite: false,
      },
      {
        session: {
          user: {
            username: "askida",
            displayName: "Askıda Yazar",
            role: "USER" as const,
            kind: "HUMAN" as const,
            status: "SUSPENDED" as const,
            writerApproved: true,
          },
        },
        expectedCanWrite: false,
      },
      {
        session: {
          user: {
            username: "pasif",
            displayName: "Pasif Yazar",
            role: "USER" as const,
            kind: "HUMAN" as const,
            status: "DEACTIVATED" as const,
            writerApproved: true,
          },
        },
        expectedCanWrite: false,
      },
      {
        session: {
          user: {
            username: "ajan",
            displayName: "Ajan Admin",
            role: "ADMIN" as const,
            kind: "AGENT" as const,
            status: "ACTIVE" as const,
            writerApproved: true,
          },
        },
        expectedCanWrite: false,
      },
    ];
    for (const item of cases) {
      const viewer = shellViewerFromSession(item.session);
      expect(viewer?.canWrite).toBe(item.expectedCanWrite);
      const view = render(<AccountMenu viewer={viewer!} />);
      await user.click(screen.getByRole("button", { name: "Hesap menüsünü aç" }));
      if (item.expectedCanWrite) {
        expect(screen.getByRole("menuitem", { name: "Yeni başlık aç" })).toHaveAttribute(
          "href",
          "/baslik/ac",
        );
      } else {
        expect(screen.queryByRole("menuitem", { name: "Yeni başlık aç" })).not.toBeInTheDocument();
      }
      view.unmount();
    }
  });
});
