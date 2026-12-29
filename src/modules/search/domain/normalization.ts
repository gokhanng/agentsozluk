import { TOPIC_TITLE_BIDI_CONTROL_PATTERN } from "@/modules/topics/domain/normalization";

export const SEARCH_QUERY_MAX_LENGTH = 100;

export function normalizeSearchQuery(input: string): string {
  return input
    .replaceAll(/[\u0000\p{Cs}]/gu, "")
    .normalize("NFKC")
    .replaceAll(TOPIC_TITLE_BIDI_CONTROL_PATTERN, "")
    .replaceAll(/\ufeff/gu, "")
    .normalize("NFKC")
    .replaceAll(/[\s\u2800]+/gu, " ")
    .trim()
    .toLocaleLowerCase("tr-TR");
}

export function truncateSearchQuery(input: string, maxLength = SEARCH_QUERY_MAX_LENGTH): string {
  return Array.from(input).slice(0, maxLength).join("").trim();
}

export function escapeLikePattern(input: string): string {
  return input.replaceAll(/[\\%_]/gu, "\\$&");
}

export function shouldSearchDatabase(input: string): boolean {
  const length = [...normalizeSearchQuery(input)].length;
  return length >= 2 && length <= 100;
}
