const whitespacePattern = /[\s\u2800]+/gu;
const diacriticPattern = /[\u0300-\u036f]/gu;
const nonAlphaNumericPattern = /[^a-z0-9]+/gu;

/*
  Görünmez biçim ve varsayılan yok sayılabilir karakterler (Unicode `Cf` ve
  `Default_Ignorable_Code_Point`): sıfır genişlikli boşluk, ZWNJ, ZWJ, yumuşak tire,
  BOM, yön denetimleri, CGJ (`U+034F`), varyasyon seçicileri (`U+FE00–U+FE0F`) ve
  Hangul dolgu karakterleri. Ekranda hiçbiri iz bırakmaz.

  Ölçüldü (27 Ağu): `normalizeTopicTitle` yalnız NFKC + boşluk sadeleştirmesi
  yaptığı için `Türkiye` ile arasına sıfır genişlikli boşluk konmuş `Türkiye`
  AYRI KAYIT oluyordu; aynısı ZWJ ve yumuşak tire için de. Yani okurun tek bir
  başlık gördüğü yerde sözlükte iki adres olabiliyordu — bu deponun parçalanma
  sorununun sessiz bir kolu. Üretimde vaka yok (0/4 460), düzeltme önleyici.

  Yalnız KARŞILAŞTIRMA ANAHTARINDAN atılıyor; görünen başlık dokunulmadan
  saklanıyor. Emoji ZWJ dizileri ve varyasyon seçicileri de bu yüzden bozulmuyor:
  `👨‍👩‍👧` ve `❤️` ekranda aynı kalır, yalnız kopya tespitinde ve sayısal son ek /
  asgari uzunluk doğrulamasında görünmez karakterler atılmış anahtarla karşılaştırılır.
*/
const invisibleFormatPattern = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

export const TOPIC_TITLE_BIDI_CONTROL_PATTERN = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

export function normalizeTopicTitle(input: string): string {
  return input
    .normalize("NFKC")
    .replaceAll(invisibleFormatPattern, "")
    .normalize("NFKC")
    .replaceAll(/\r\n?|\n/gu, " ")
    .replaceAll(whitespacePattern, " ")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKC");
}

/**
 * Başlık doğrulama kurallarının bağımlılıksız ortak çekirdeği; hem Zod şeması
 * hem istemci/renderer/arama yüzeyleri aynı kuralları uygular.
 */
export function validateTopicTitle(input: string): {
  displayTitle: string;
  normalizedTitle: string;
  issues: string[];
} {
  // JavaScript `\s`, BOM (`U+FEFF`) karakterini de eşler; boşluğa dönüşmemesi için
  // sadeleştirmeden önce kaldırılır ve ardından yeniden NFKC bileştirmesi yapılır.
  const displayTitle = input
    .normalize("NFKC")
    .replaceAll(TOPIC_TITLE_BIDI_CONTROL_PATTERN, "")
    .replaceAll(/\ufeff/gu, "")
    .normalize("NFKC")
    .replaceAll(/\r\n?|\n/gu, " ")
    .replaceAll(whitespacePattern, " ")
    .trim();
  const issues: string[] = [];
  // BOM/bidi temizliği sırasında iki ayrık vekilin birleşmemesi için ham girdiyi de denetle.
  if (/[\u0000\p{Cs}]/u.test(input) || /[\p{Cc}\p{Cs}]/u.test(displayTitle))
    issues.push("Başlık geçersiz kontrol karakteri içeremez.");
  const normalizedTitle = normalizeTopicTitle(displayTitle);
  const length = [...normalizedTitle].length;
  if (length < 2) issues.push("Başlık en az 2 karakter olmalıdır.");
  if (length > 100) issues.push("Başlık en fazla 100 karakter olabilir.");
  if (/--[0-9]+$/u.test(displayTitle) || /--[0-9]+$/u.test(normalizedTitle))
    issues.push("Başlık sayısal içerik adresiyle aynı biçimde bitemez.");
  return { displayTitle, normalizedTitle, issues };
}

export function parseValidTopicTitle(input: string): string | null {
  const result = validateTopicTitle(input);
  return result.issues.length === 0 ? result.displayTitle : null;
}

export function createTopicSlug(input: string, fallback = "baslik"): string {
  const slug = input
    .normalize("NFKD")
    .replaceAll(invisibleFormatPattern, "")
    .replaceAll("ı", "i")
    .replaceAll("İ", "I")
    .replaceAll(diacriticPattern, "")
    .toLowerCase()
    .replaceAll(nonAlphaNumericPattern, "-")
    .replaceAll(/-+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .slice(0, 80)
    .replaceAll(/-$/gu, "");

  return slug || fallback;
}

export function canonicalTopicPath(publicId: number, titleOrSlug: string): string {
  const slug = titleOrSlug.includes(" ") ? createTopicSlug(titleOrSlug) : titleOrSlug;
  return `/baslik/${slug}--${publicId}`;
}
