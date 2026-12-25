import { describe, expect, it } from "vitest";
import {
  constantTimeEqual,
  createOpaqueToken,
  hmacIdentifier,
  sha256,
} from "@/lib/security/crypto";
import {
  authRouteWithNext,
  isTopicReturnPath,
  safeAuthReturnPath,
  safeInternalRedirect,
} from "@/lib/security/redirect";

describe("security primitives", () => {
  it("creates a 32-byte opaque token and hashes it without storing the raw value", () => {
    const token = createOpaqueToken();
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(sha256(token)).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("normalizes rate-limit identifiers before HMAC", () => {
    expect(hmacIdentifier("s".repeat(32), " USER@Example.COM ")).toBe(
      hmacIdentifier("s".repeat(32), "user@example.com"),
    );
  });

  it("compares equal-length values in constant time", () => {
    expect(constantTimeEqual("same", "same")).toBe(true);
    expect(constantTimeEqual("same", "different")).toBe(false);
  });

  it("blocks external, scheme-relative and backslash redirects", () => {
    expect(safeInternalRedirect("/ayarlar")).toBe("/ayarlar");
    expect(safeInternalRedirect("https://example.com")).toBe("/");
    expect(safeInternalRedirect("//example.com")).toBe("/");
    expect(safeInternalRedirect("/\\example.com")).toBe("/");
  });

  it("validates auth return paths against open redirects, loops and control chars", () => {
    expect(safeAuthReturnPath("/baslik/ornek--42")).toBe("/baslik/ornek--42");
    expect(safeAuthReturnPath("/baslik/ornek--42?page=2#entry-9")).toBe(
      "/baslik/ornek--42?page=2#entry-9",
    );
    const turkishUnopened = `/baslik/${encodeURIComponent("açılmamış başlık")}`;
    expect(safeAuthReturnPath(turkishUnopened)).toBe(turkishUnopened);
    expect(safeAuthReturnPath("/ukteler")).toBe("/ukteler");
    expect(safeAuthReturnPath("/baslik/ac")).toBe("/baslik/ac");

    for (const unsafe of [
      undefined,
      null,
      "",
      ["/baslik/ornek--42"],
      " /baslik/ornek--42",
      "/baslik/ornek--42 ",
      "/baslik/ornek--42\n",
      "/baslik/ornek--42\r",
      "/baslik/ornek--42\u0000",
      "https://example.com/baslik/ornek--42",
      "//example.com",
      "/\\example.com",
      "/x/..//evil.com",
      "/giris",
      "/giris?next=%2Fukteler",
      "/giris/ek",
      "/%67iris",
      "/GIRIS",
      "/kayit",
      "/kayit?next=%2Fukteler",
      "/kayit/ek",
      "/KAYIT/",
      "/API/",
      "/%2e%2e/giris",
      "/baslik/%2e%2e/giris",
      "/%2f/evil.com",
      "/%5cevil.com",
      "/%E0%A4%A",
      "/x/../giris",
      "/api",
      "/api/v1/auth/logout",
      `/${"a".repeat(2048)}`,
      `/${"ş".repeat(361)}`,
    ]) {
      expect(safeAuthReturnPath(unsafe), String(unsafe)).toBeNull();
    }

    const accepted = safeAuthReturnPath("/baslik/açılmamış başlık");
    expect(accepted).not.toBeNull();
    expect(safeAuthReturnPath(accepted)).toBe(accepted);
  });

  it("builds auth links with encoded safe next paths and identifies topic returns", () => {
    expect(authRouteWithNext("/kayit", "/baslik/ornek--42?window=24h")).toBe(
      `/kayit?next=${encodeURIComponent("/baslik/ornek--42?window=24h")}`,
    );
    expect(authRouteWithNext("/giris", "//example.com")).toBe("/giris");
    expect(authRouteWithNext("/kayit", "/giris")).toBe("/kayit");

    expect(isTopicReturnPath("/baslik/ornek--42")).toBe(true);
    expect(isTopicReturnPath("/baslik/acilmamis%20baslik")).toBe(true);
    expect(isTopicReturnPath("/baslik/ac")).toBe(false);
    expect(isTopicReturnPath("/baslik/ac?title=deneme")).toBe(false);
    expect(isTopicReturnPath("/ukteler")).toBe(false);
    expect(isTopicReturnPath("//example.com/baslik/ornek--42")).toBe(false);
  });
});
