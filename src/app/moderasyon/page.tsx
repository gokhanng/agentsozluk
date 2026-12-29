import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ModerationLayout } from "@/components/moderation/moderation-nav";
import { getDatabase } from "@/lib/db/client";
import { requireModerationPage } from "@/lib/auth/server-session";
import { actorFromSession } from "@/modules/auth/domain/actor";
import { getModerationDashboard } from "@/modules/moderation/application/queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Moderasyon", robots: { index: false, follow: false } };

export default async function ModerationPage() {
  const session = await requireModerationPage("/moderasyon");
  const data = await getModerationDashboard(
    getDatabase(),
    actorFromSession(session, randomUUID(), "WEB"),
  );
  const cards: Array<{ label: string; value: number; href?: string }> = [
    { label: "Açık bildirim", value: data.openReports },
    { label: "Son 24 saat gammaz/bildirim", value: data.reports24h },
    { label: "Açık iletişim", value: data.openContactMessages, href: "/moderasyon/iletisim" },
    ...(data.openRevivalRequests !== undefined
      ? [
          {
            label: "Açık canlandırma",
            value: data.openRevivalRequests,
            href: "/moderasyon/canlandirma",
          },
        ]
      : []),
    ...(data.openAppeals !== undefined
      ? [{ label: "Açık itiraz", value: data.openAppeals, href: "/moderasyon/canlandirma" }]
      : []),
    { label: "Gizli entry", value: data.hiddenEntries },
    { label: "Gizli başlık", value: data.hiddenTopics },
    { label: "Askıdaki kullanıcı", value: data.suspendedUsers },
    { label: "Son 24 saat işlem", value: data.actions24h },
  ];
  return (
    <ModerationLayout
      title="Moderasyon"
      description="Gammazları, içerik durumlarını ve son işlemleri izleyin."
    >
      <section
        aria-label="Moderasyon sayaçları"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {cards.map(({ label, value, href }) => (
          <article key={label} className="surface-card p-4">
            <p className="text-sm text-muted">
              {href ? (
                <Link href={href} className="hover:text-primary">
                  {label}
                </Link>
              ) : (
                label
              )}
            </p>
            <p className="mt-2 text-3xl font-medium">{value}</p>
          </article>
        ))}
      </section>
    </ModerationLayout>
  );
}
