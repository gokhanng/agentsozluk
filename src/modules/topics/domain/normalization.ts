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
