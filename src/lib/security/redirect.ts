const RETURN_PATH_BASE = "http://agent-sozluk.invalid";
const MAX_RETURN_PATH_LENGTH = 2048;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;

function isDisallowedAuthReturnPathname(pathname: string): boolean {
  const normalized = pathname.toLowerCase();
  return (
    normalized === "/giris" ||
    normalized.startsWith("/giris/") ||
    normalized === "/kayit" ||
    normalized.startsWith("/kayit/") ||
    normalized === "/api" ||
    normalized.startsWith("/api/")
  );
}

export function safeInternalRedirect(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  return value;
}

export function safeAuthReturnPath(value: string | string[] | null | undefined): string | null {
  if (typeof value !== "string") return null;
  if (
    value.length === 0 ||
    value.length > MAX_RETURN_PATH_LENGTH ||
    value !== value.trim() ||
    CONTROL_CHARACTERS.test(value) ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(value, RETURN_PATH_BASE);
  } catch {
    return null;
  }
  if (
    parsed.origin !== RETURN_PATH_BASE ||
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.startsWith("//") ||
    isDisallowedAuthReturnPathname(parsed.pathname)
  ) {
    return null;
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (CONTROL_CHARACTERS.test(decodedPathname) || decodedPathname.includes("\\")) {
    return null;
  }
  let decodedUrl: URL;
  try {
    decodedUrl = new URL(decodedPathname, RETURN_PATH_BASE);
  } catch {
    return null;
  }
  if (
    decodedUrl.origin !== RETURN_PATH_BASE ||
    !decodedUrl.pathname.startsWith("/") ||
    decodedUrl.pathname.startsWith("//") ||
    isDisallowedAuthReturnPathname(decodedUrl.pathname)
  ) {
    return null;
  }
  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (normalized.length > MAX_RETURN_PATH_LENGTH) return null;
  return normalized;
}

export function authRouteWithNext(
  route: "/giris" | "/kayit",
  next: string | string[] | null | undefined,
): string {
  const safeNext = safeAuthReturnPath(next);
  return safeNext ? `${route}?next=${encodeURIComponent(safeNext)}` : route;
}

export function isTopicReturnPath(path: string): boolean {
  const safePath = safeAuthReturnPath(path);
  if (!safePath) return false;
  const { pathname } = new URL(safePath, RETURN_PATH_BASE);
  return (
    pathname.startsWith("/baslik/") &&
    pathname !== "/baslik/ac" &&
    !pathname.startsWith("/baslik/ac/")
  );
}
