import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

export const SEARCH_QUERY_MAX_LENGTH = 100;

export function normalizeSearchQuery(input: string): string {
  return normalizeTopicTitle(input.replaceAll(/[\u0000\p{Cs}]/gu, ""));
}

export function truncateSearchQuery(input: string, maxLength = SEARCH_QUERY_MAX_LENGTH): string {
  return Array.from(input).slice(0, maxLength).join("").trim();
}

export function sanitizeFilterQuery(input: string, maxLength = SEARCH_QUERY_MAX_LENGTH): string {
  return truncateSearchQuery(input.replaceAll(/[\u0000\p{Cs}]/gu, "").normalize("NFKC"), maxLength);
}

export function normalizeTurkishFilterText(input: string): string {
  return input.normalize("NFKC").replaceAll(/\s+/gu, " ").trim().toLocaleLowerCase("tr-TR");
}

export function normalizeUsernameFilterQuery(input: string): string {
  return input.normalize("NFKC").trim().replaceAll("İ", "i").toLowerCase();
}

export function escapeLikePattern(input: string): string {
  return input.replaceAll(/[\\%_]/gu, "\\$&");
}

export function shouldSearchDatabase(input: string): boolean {
  const length = [...normalizeSearchQuery(input)].length;
  return length >= 2 && length <= 100;
}
