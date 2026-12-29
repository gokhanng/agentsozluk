import { normalizeEntrySearchText } from "@/modules/entries/domain/entry";
import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

export const SEARCH_QUERY_MAX_LENGTH = 100;
export const SEED_BODY_QUERY_MAX_LENGTH = 120;

export function normalizeSearchQuery(input: string): string {
  return normalizeTopicTitle(input.replaceAll(/[\u0000\p{Cs}]/gu, ""));
}

export function truncateSearchQuery(input: string, maxLength = SEARCH_QUERY_MAX_LENGTH): string {
  return Array.from(input).slice(0, maxLength).join("").trim();
}

export function prepareFilterQuery(input: string): string {
  return input
    .replaceAll(/[\u0000\p{Cs}]/gu, "")
    .normalize("NFKC")
    .trim();
}

export function sanitizeFilterQuery(input: string, maxLength = SEARCH_QUERY_MAX_LENGTH): string {
  return truncateSearchQuery(prepareFilterQuery(input), maxLength);
}

export function normalizeUsernameFilterQuery(input: string): string {
  return input.normalize("NFKC").trim().replaceAll("İ", "i").toLowerCase();
}

export function compactModerationTopicFilterQuery(input: string): string {
  const cleaned = prepareFilterQuery(input);
  if (!cleaned) return "";
  const topicQuery = normalizeTopicTitle(cleaned);
  const chars = [...topicQuery];
  if (chars.length === 0) return "\u200b";
  if (chars.length > SEARCH_QUERY_MAX_LENGTH) {
    return chars.slice(0, SEARCH_QUERY_MAX_LENGTH + 1).join("");
  }
  return topicQuery;
}

export function compactModerationUserFilterQuery(input: string): string {
  const cleaned = prepareFilterQuery(input);
  if (!cleaned) return "";
  const collapsed = cleaned.replaceAll(/\s+/gu, " ").trim();
  const chars = [...collapsed];
  if (chars.length > SEARCH_QUERY_MAX_LENGTH) {
    return chars.slice(0, SEARCH_QUERY_MAX_LENGTH + 1).join("");
  }
  return collapsed;
}

export function compactSeedFilterQuery(input: string): string {
  const cleaned = prepareFilterQuery(input);
  if (!cleaned) return "";
  const normalizedLineBreaks = cleaned.replaceAll(/\r\n?|\r/gu, "\n");
  if ([...normalizeEntrySearchText(normalizedLineBreaks)].length <= SEED_BODY_QUERY_MAX_LENGTH) {
    return normalizedLineBreaks;
  }
  const topicQuery = normalizeTopicTitle(cleaned);
  const topicLength = [...topicQuery].length;
  if (topicLength > 0 && topicLength <= SEARCH_QUERY_MAX_LENGTH) {
    return `${"\u200b".repeat(SEED_BODY_QUERY_MAX_LENGTH + 1 - topicLength)}${topicQuery}`;
  }
  return "a".repeat(SEED_BODY_QUERY_MAX_LENGTH + 1);
}

export function escapeLikePattern(input: string): string {
  return input.replaceAll(/[\\%_]/gu, "\\$&");
}

export function shouldSearchDatabase(input: string): boolean {
  const length = [...normalizeSearchQuery(input)].length;
  return length >= 2 && length <= 100;
}
