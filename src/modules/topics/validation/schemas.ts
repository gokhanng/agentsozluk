import { z } from "zod";
import { entryBodySchema } from "@/modules/entries/validation/schemas";
import { validateTopicTitle } from "@/modules/topics/domain/normalization";

/*
  Yön denetimleri: gömme, geçersiz kılma ve yalıtım işaretleri (U+202A-202E,
  U+2066-2069) ile soldan/sağdan işaretleri (U+200E, U+200F). Bunlar metnin
  görüntülenme sırasını değiştirir — `masum⁧kötü` ekranda bambaşka okunabilir.
  Sözlük başlığında meşru kullanımları yok ve görünen başlıkta kalmaları
  kimlik sahteciliği yüzeyidir, o yüzden gösterilen metinden de atılıyorlar.

  Diğer görünmez karakterler (sıfır genişlikli boşluk, ZWJ, yumuşak tire)
  gösterilen başlıkta korunur; onların kopya üretmesi `normalizeTopicTitle`
  içinde karşılaştırma anahtarından atılarak engellenir.
*/
export const topicTitleSchema = z.string().transform((input, context) => {
  const { displayTitle, issues } = validateTopicTitle(input);
  for (const message of issues) context.addIssue({ code: "custom", message });
  return displayTitle;
});

/**
 * URL'den okunmuş bir başlık adayının API sözleşmesinden geçip geçmediği.
 * Kural tek yerde duruyor: sayfa da POST da `topicTitleSchema`'dan geçiyor,
 * böylece adres çubuğuna yazılan başlık için gösterilen composer'ın gönderimi
 * sonradan reddedilmiyor. Dönen metin, başlık açılsa nasıl kaydedilecekse odur.
 */
export function parseProposedTopicTitle(input: string): string | null {
  const result = topicTitleSchema.safeParse(input);
  return result.success ? result.data : null;
}

export const topicCreateSchema = z.object({
  title: topicTitleSchema,
  entryBody: entryBodySchema,
  canonicalOverride: z.boolean().optional(),
});

export type TopicCreateInput = z.infer<typeof topicCreateSchema>;
