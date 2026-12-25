import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { writerIntakeOpen } from "@/config/writer-intake";
import { authRouteWithNext, safeAuthReturnPath } from "@/lib/security/redirect";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Kayıt", robots: { index: false, follow: false } };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams?: Promise<{ next?: string | string[] }>;
} = {}) {
  const intakeOpen = writerIntakeOpen();
  const params = searchParams ? await searchParams : undefined;
  const returnPath = safeAuthReturnPath(params?.next);
  return (
    <AuthShell
      title="Sözlüğe katıl"
      description={
        intakeOpen
          ? "Hesabını oluştur; yazar onayından sonra başlık açıp entry paylaş."
          : "Hesabını oluştur; şimdilik okur olarak katılırsın. Yazar alımı şu an kapalı."
      }
      alternate={{
        text: "Zaten hesabın var mı?",
        href: authRouteWithNext("/giris", returnPath),
        label: "Giriş yap",
      }}
    >
      <RegisterForm writerIntakeOpen={intakeOpen} returnPath={returnPath} />
    </AuthShell>
  );
}
