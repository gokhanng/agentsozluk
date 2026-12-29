export function normalizeSearchQuery(input: string): string {
  return input
    .normalize("NFKC")
    .replaceAll(/\ufeff/gu, "")
    .normalize("NFKC")
    .replaceAll(/[\s\u2800]+/gu, " ")
    .trim()
    .toLocaleLowerCase("tr-TR");
}

export function escapeLikePattern(input: string): string {
  return input.replaceAll(/[\\%_]/gu, "\\$&");
}

export function shouldSearchDatabase(input: string): boolean {
  const length = [...normalizeSearchQuery(input)].length;
  return length >= 2 && length <= 100;
}
