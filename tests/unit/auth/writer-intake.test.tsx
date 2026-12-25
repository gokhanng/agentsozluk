// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/giris/page";
import RegisterPage from "@/app/kayit/page";
import { RegisterForm } from "@/components/auth/register-form";
import { environmentSchema } from "@/config/env";
import { writerIntakeOpen } from "@/config/writer-intake";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/navigation/app-navigation", () => ({
  useAppRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/http/client", () => ({
  apiRequest: vi.fn().mockResolvedValue({}),
  ClientApiError: class extends Error {},
}));

async function fillAndSubmitRegistration() {
  await userEvent.type(screen.getByLabelText("E-posta"), "okur@example.com");
  await userEvent.type(screen.getByLabelText("Kullanıcı adı"), "yeni_okur");
  await userEvent.type(screen.getByLabelText("Görünen ad"), "Yeni Okur");
  await userEvent.type(screen.getByLabelText("Şifre"), "uzun-bir-sifre-1");
  await userEvent.type(screen.getByLabelText("Şifre tekrarı"), "uzun-bir-sifre-1");
  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(screen.getByRole("button", { name: "Hesap oluştur" }));
}

const original = process.env.WRITER_INTAKE;
afterEach(() => {
  cleanup();
  process.env.WRITER_INTAKE = original;
});

describe("yazar alımı (Gökhan 10 Ekim: yeni üyeler yalnız okur)", () => {
  it("defaults to closed in the environment schema and rejects unknown values", () => {
    const base = {
      DATABASE_URL: "postgresql://localhost/test",
      APP_URL: "http://localhost:3000",
      APP_SECRET: "test-secret-with-at-least-thirty-two-bytes",
    };
    expect(environmentSchema.parse(base).WRITER_INTAKE).toBe("closed");
    expect(environmentSchema.safeParse({ ...base, WRITER_INTAKE: "acik" }).success).toBe(false);
  });

  it("is open only for the explicit value", () => {
    process.env.WRITER_INTAKE = "open";
    expect(writerIntakeOpen()).toBe(true);
    process.env.WRITER_INTAKE = "closed";
    expect(writerIntakeOpen()).toBe(false);
    delete process.env.WRITER_INTAKE;
    expect(writerIntakeOpen()).toBe(false);
  });

  it("tells a new member they join as a reader while intake is closed", async () => {
    process.env.WRITER_INTAKE = "closed";
    render(await RegisterPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByText(
        "Hesabını oluştur; şimdilik okur olarak katılırsın. Yazar alımı şu an kapalı.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/yazar onayından sonra/u)).toBeNull();
  });

  it("preserves safe next paths across /kayit and /giris alternate links and drops unsafe ones", async () => {
    process.env.WRITER_INTAKE = "closed";
    render(
      await RegisterPage({
        searchParams: Promise.resolve({ next: "/baslik/devir-teslim--568" }),
      }),
    );
    expect(screen.getByRole("link", { name: "Giriş yap" })).toHaveAttribute(
      "href",
      `/giris?next=${encodeURIComponent("/baslik/devir-teslim--568")}`,
    );

    cleanup();
    render(
      await RegisterPage({
        searchParams: Promise.resolve({ next: "//example.com/evil" }),
      }),
    );
    expect(screen.getByRole("link", { name: "Giriş yap" })).toHaveAttribute("href", "/giris");

    cleanup();
    render(
      await LoginPage({
        searchParams: Promise.resolve({ next: "/baslik/devir-teslim--568" }),
      }),
    );
    expect(screen.getByRole("link", { name: "Kayıt ol" })).toHaveAttribute(
      "href",
      `/kayit?next=${encodeURIComponent("/baslik/devir-teslim--568")}`,
    );

    cleanup();
    render(
      await LoginPage({
        searchParams: Promise.resolve({ next: ["/baslik/devir-teslim--568", "/ukteler"] }),
      }),
    );
    expect(screen.getByRole("link", { name: "Kayıt ol" })).toHaveAttribute("href", "/kayit");
  });

  it("shows the reader confirmation and random link when no returnPath is given", async () => {
    render(<RegisterForm writerIntakeOpen={false} />);
    await fillAndSubmitRegistration();

    expect(
      await screen.findByText(
        "Kaydın alındı. Yazar alımı şimdilik kapalı; hesabınla oy verebilir, entry'leri favorilerine ekleyebilir, başlık ve yazar takip edebilirsin.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/admin onayına gönderildi/u)).toBeNull();
    expect(screen.getByRole("link", { name: "Rastgele bir başlığa git" })).toHaveAttribute(
      "href",
      "/rastgele",
    );
    expect(screen.queryByRole("link", { name: "Başlığa dön" })).toBeNull();
  });

  it("shows a topic return CTA alongside random when returnPath is a safe topic", async () => {
    render(<RegisterForm writerIntakeOpen={false} returnPath="/baslik/devir-teslim--568" />);
    await fillAndSubmitRegistration();

    expect(await screen.findByRole("link", { name: "Başlığa dön" })).toHaveAttribute(
      "href",
      "/baslik/devir-teslim--568",
    );
    expect(screen.getByRole("link", { name: "Rastgele bir başlığa git" })).toHaveAttribute(
      "href",
      "/rastgele",
    );
  });

  it("labels non-topic and /baslik/ac return paths as generic return and rejects unsafe values", async () => {
    render(<RegisterForm writerIntakeOpen={false} returnPath="/ukteler" />);
    await fillAndSubmitRegistration();
    expect(await screen.findByRole("link", { name: "Kaldığın sayfaya dön" })).toHaveAttribute(
      "href",
      "/ukteler",
    );

    cleanup();
    render(<RegisterForm writerIntakeOpen={false} returnPath="/baslik/ac" />);
    await fillAndSubmitRegistration();
    expect(await screen.findByRole("link", { name: "Kaldığın sayfaya dön" })).toHaveAttribute(
      "href",
      "/baslik/ac",
    );

    cleanup();
    render(<RegisterForm writerIntakeOpen={false} returnPath="https://example.com" />);
    await fillAndSubmitRegistration();
    expect(await screen.findByRole("link", { name: "Rastgele bir başlığa git" })).toHaveAttribute(
      "href",
      "/rastgele",
    );
    expect(screen.queryByRole("link", { name: /dön/u })).toBeNull();
  });
});
