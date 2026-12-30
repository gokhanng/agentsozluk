import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

export const sourceTopicMatchesKey = "sourceTopicMatches";
export const sourceTopicMenuLimit = 3;
export const sourceTopicMatchLimit = 16;
const termsPerItem = 160;
const maxWords = 6;

type SourceExcerpt = {
  sourceStatus: string;
  title: string;
  summary: string | null;
  safeText: string;
};

export type SourceTopicMatch = { id: string; title: string; offer: boolean };

export function sourceTopicMatches(value: unknown): SourceTopicMatch[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, sourceTopicMatchLimit)
    .filter(
      (item): item is SourceTopicMatch =>
        item !== null &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item.offer === "boolean",
    );
}

// Kırpma, örneğin "İzmirli" sözcüğünü var olan "İzmir" başlığına çevirmesin.
function excerpt(text: string, limit: number) {
  const truncated = text.length === limit && text.endsWith("…");
  const part = text.slice(0, truncated ? limit - 1 : limit);
  return truncated || /^[\p{L}\p{N}\p{M}\p{Cf}]/u.test(text.slice(limit))
    ? part.replace(/[\p{L}\p{N}\p{M}\p{Cf}]+$/u, "")
    : part;
}

// Sadece sunulmuş metinde yan yana geçen sözcükleri ara. Örneğin "İzmir'in"
// içinden İzmir çıkar, "İzmirli" içinden çıkmaz. Noktalama üzerinden iki ayrı
// ifadeyi birleştirme. Eser adlarındaki kısa çizgi, iki nokta ve kesmeyi koru.
function* phrases(text: string) {
  const normalized = normalizeTopicTitle(text);
  const words = [...normalized.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)];
  for (const [index, first] of words.entries()) {
    if (/[\p{L}\p{M}\p{N}]['’]$/u.test(normalized.slice(0, first.index))) continue;
    for (let end = index; end < Math.min(index + maxWords, words.length); end++) {
      const last = words[end]!;
      if (end > index) {
        const previous = words[end - 1]!;
        const gap = normalized.slice(previous.index + previous[0].length, last.index);
        if (!/^(?: |: |[-/’'])$/u.test(gap)) break;
      }
      const term = normalized.slice(first.index, last.index + last[0].length);
      if (term.length > 100) break;
      if (term.length >= 4 && /\p{L}/u.test(term)) yield { term, words: end - index + 1 };
    }
  }
}

/**
 * Başlıklar önce, sonra kısa girişler. Uzun eşleşme kısa bir yer adının
 * önüne geçsin. Bir öğenin diğerlerinin arama bütçesini tüketmesine izin verme.
 * Burada üretilen metinler hiçbir zaman menüye veya kanıt kümesine yazılmaz.
 */
export function sourceTopicTerms(items: readonly SourceExcerpt[]): string[] {
  const terms = new Map<string, number>();
  for (const item of items.slice(0, 10)) {
    if (item.sourceStatus !== "TRUSTED") continue;
    const seen = new Set<string>();
    for (const [part, text] of [
      excerpt(item.title, 300),
      excerpt(item.summary ?? "", 220),
      excerpt(item.safeText, 220),
    ].entries()) {
      for (const { term, words } of phrases(text)) {
        if (seen.size >= termsPerItem) break;
        if (seen.has(term)) continue;
        seen.add(term);
        const priority = (part === 0 ? maxWords : 0) + words;
        terms.set(term, Math.max(priority, terms.get(term) ?? 0));
      }
    }
  }
  return [...terms].sort((a, b) => b[1] - a[1]).map(([term]) => term);
}
