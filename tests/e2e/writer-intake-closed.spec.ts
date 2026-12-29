import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { topicPublicUrl } from "@/lib/routing/public-urls";

const CLOSED_MESSAGE = "Yazar alımı şimdilik kapalı.";
const CLOSED_REGISTRATION_TEXT =
  "Kaydın alındı. Yazar alımı şimdilik kapalı; hesabınla oy verebilir, entry'leri favorilerine ekleyebilir, başlık ve yazar takip edebilirsin.";
const TOPIC_GUEST_CLOSED_COPY =
  "Entry yazmak için onaylı yazar hesabı gerekir; yazar alımı şimdilik kapalı. Okur hesabı oluşturarak oy verebilir, entry’leri favorilerine ekleyebilir ve başlığı takip edebilirsin.";
const UNOPENED_GUEST_CLOSED_COPY =
  "Başlık açmak için onaylı yazar hesabı gerekir; yazar alımı şimdilik kapalı. Mevcut yazar hesabın varsa giriş yapabilir veya okur olarak kayıt olabilirsin.";
const UKTE_GUEST_CLOSED_COPY =
  "Ukte bırakmak için onaylı yazar hesabı gerekir; yazar alımı şimdilik kapalı. Mevcut yazar hesabın varsa giriş yapabilir, okur olarak kayıt olup açık ukteleri ve başlıkları takip edebilirsin.";

interface ApiResponsePayload {
  data?: {
    user?: { id?: string; writerApproved?: boolean };
    csrfToken?: string;
    topics?: unknown[];
    [key: string]: unknown;
  } & Record<string, unknown>;
  error?: { code?: string; message?: string };
}

interface ApiCallResult {
  status: number;
  payload: ApiResponsePayload;
}

async function assertNoSeriousAccessibilityViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
    contextLabel,
  ).toEqual([]);
}

async function apiJson(
  page: Page,
  path: string,
  options: {
    method: "GET" | "POST";
    body?: Record<string, unknown>;
    csrf?: boolean;
    idempotencyKey?: string;
  },
): Promise<ApiCallResult> {
  return page.evaluate(
    async ({ path: requestPath, method, body, csrf, idempotencyKey }) => {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      if (csrf) {
        const csrfResponse = await fetch("/api/v1/auth/csrf", { cache: "no-store" });
        const csrfPayload = (await csrfResponse.json()) as { data?: { csrfToken?: string } };
        if (!csrfResponse.ok || !csrfPayload.data?.csrfToken) {
          throw new Error(`CSRF token alınamadı (HTTP ${csrfResponse.status}).`);
        }
        headers["X-CSRF-Token"] = csrfPayload.data.csrfToken;
      }
      const response = await fetch(requestPath, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const payload = (await response.json()) as ApiResponsePayload;
      return { status: response.status, payload };
    },
    options.method === "POST"
      ? {
          path,
          method: options.method,
          body: options.body,
          csrf: Boolean(options.csrf),
          idempotencyKey: options.idempotencyKey,
        }
      : {
          path,
          method: options.method,
          body: undefined,
          csrf: false,
          idempotencyKey: undefined,
        },
  );
}

async function getFirstSeededTopic(page: Page): Promise<{
  id: string;
  url: string;
  title: string;
}> {
  const result = await apiJson(page, "/api/v1/topics?feed=recent&page=1&pageSize=1", {
    method: "GET",
  });
  expect(result.status).toBe(200);
  const items = Array.isArray(result.payload.data)
    ? (result.payload.data as Array<{
        id?: unknown;
        publicId?: unknown;
        slug?: unknown;
        title?: unknown;
      }>)
    : [];
  const topic = items[0];
  if (
    typeof topic?.id !== "string" ||
    topic.id.length === 0 ||
    typeof topic.publicId !== "number" ||
    !Number.isInteger(topic.publicId) ||
    topic.publicId < 1 ||
    typeof topic.slug !== "string" ||
    topic.slug.length === 0 ||
    typeof topic.title !== "string" ||
    topic.title.length === 0
  ) {
    throw new Error("E2E_SEEDED_TOPIC_MISSING");
  }
  return {
    id: topic.id,
    url: topicPublicUrl({ slug: topic.slug, publicId: topic.publicId }),
    title: topic.title,
  };
}

test.describe("@desktop closed writer intake flow", () => {
  test("enforces reader-only signup, closed admin approval and approved writer access", async ({
    browser,
    page,
  }) => {
    test.setTimeout(180_000);
    const suffix = Date.now().toString(36);
    const email = `e2e-closed-d-${suffix}@example.test`;
    const username = `okur_d_${suffix}`;
    const displayName = `Okur D ${suffix}`;
    const password = "OkurParola12345";
    const unopenedPath = `/baslik/${encodeURIComponent(`kapalı alım e2e açılmamış başlık d ${suffix}`)}`;
    const writerTopicTitle = `Kapalı alım onaylı yazar başlığı ${suffix}`;
    const writerFirstEntry = `Onaylı yazar ${suffix} kapalı alım koşusunda ilk entry'yi oluşturdu.`;
    const writerSecondEntry = `Onaylı yazar ${suffix} aynı başlığa ikinci entry'yi de ekleyebildi.`;
    const writerUkteTitle = `kapalı alım ukte ${suffix}`;

    await page.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.231" });
    await page.goto("/kayit");
    await assertNoSeriousAccessibilityViolations(page, "guest-kayit-closed");

    const seededTopic = await getFirstSeededTopic(page);

    // 1. Misafir akışı: yazma yüzeyleri gizli, okur/yazar açıklamaları görünür ve sunucu 401 dönüyor.
    await page.goto(seededTopic.url);
    await expect(page.getByLabel("Yeni entry")).toHaveCount(0);
    await expect(page.locator("main")).toContainText(TOPIC_GUEST_CLOSED_COPY);
    await expect(
      page.locator("main").getByRole("link", { name: "Okur olarak kayıt ol", exact: true }),
    ).toHaveAttribute("href", `/kayit?next=${encodeURIComponent(seededTopic.url)}`);
    await expect(
      page.locator("main").getByRole("link", { name: "Giriş", exact: true }),
    ).toHaveAttribute("href", `/giris?next=${encodeURIComponent(seededTopic.url)}`);
    await assertNoSeriousAccessibilityViolations(page, "guest-topic-closed");

    // 24 saat filtresi korunuyor; menüden tüm zamanlara geçiş çalışıyor.
    await page.goto(`${seededTopic.url}?window=24h`);
    const windowMenu = page.getByRole("navigation", { name: "Zaman penceresi" });
    await windowMenu.locator("summary").filter({ hasText: "son 24 saat" }).click();
    await windowMenu.getByRole("link", { name: "tümü", exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`${seededTopic.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "u"),
    );
    await expect(page.locator("main article").first()).toBeVisible();

    await page.goto(unopenedPath);
    await expect(page.getByRole("textbox", { name: "İlk entry", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ukte bırak" })).toHaveCount(0);
    await expect(page.locator("main")).toContainText(UNOPENED_GUEST_CLOSED_COPY);
    await expect(
      page.locator("main").getByRole("link", { name: "Okur olarak kayıt ol", exact: true }),
    ).toHaveAttribute("href", `/kayit?next=${encodeURIComponent(unopenedPath)}`);
    await expect(
      page.locator("main").getByRole("link", { name: "Giriş", exact: true }),
    ).toHaveAttribute("href", `/giris?next=${encodeURIComponent(unopenedPath)}`);
    await assertNoSeriousAccessibilityViolations(page, "guest-unopened-closed");

    await page.goto("/ukteler");
    await expect(page.getByRole("button", { name: "Ukte bırak" })).toHaveCount(0);
    await expect(page.locator("main")).toContainText(UKTE_GUEST_CLOSED_COPY);
    await expect(
      page.locator("main").getByRole("link", { name: "Okur olarak kayıt ol", exact: true }),
    ).toHaveAttribute("href", "/kayit?next=%2Fukteler");
    await expect(
      page.locator("main").getByRole("link", { name: "Giriş", exact: true }),
    ).toHaveAttribute("href", "/giris?next=%2Fukteler");
    await assertNoSeriousAccessibilityViolations(page, "guest-ukteler-closed");

    const guestTopicPost = await apiJson(page, "/api/v1/topics", {
      method: "POST",
      idempotencyKey: randomUUID(),
      body: {
        title: `Misafir başlık denemesi ${suffix}`,
        entryBody: `Misafir hesabı olmadan ${suffix} başlık açma denemesi reddedilmeli.`,
      },
    });
    expect(guestTopicPost.status).toBe(401);
    expect(guestTopicPost.payload.error?.code).toBe("AUTH_REQUIRED");

    const guestEntryPost = await apiJson(page, `/api/v1/topics/${seededTopic.id}/entries`, {
      method: "POST",
      idempotencyKey: randomUUID(),
      body: {
        body: `Misafir hesabı olmadan ${suffix} entry yazma denemesi reddedilmeli.`,
      },
    });
    expect(guestEntryPost.status).toBe(401);
    expect(guestEntryPost.payload.error?.code).toBe("AUTH_REQUIRED");

    const guestUktePost = await apiJson(page, "/api/v1/uktes", {
      method: "POST",
      idempotencyKey: randomUUID(),
      body: { title: `misafir ukte denemesi ${suffix}` },
    });
    expect(guestUktePost.status).toBe(401);
    expect(guestUktePost.payload.error?.code).toBe("AUTH_REQUIRED");

    // 2. Başlıktan kayıt akışı, kayıt sonrası aynı başlığa dönüş ve okur etkileşimleri.
    await page.goto(seededTopic.url);
    await page
      .locator("main")
      .getByRole("link", { name: "Okur olarak kayıt ol", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(
        `/kayit\\?next=${encodeURIComponent(seededTopic.url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        "u",
      ),
    );
    await page.getByLabel("E-posta").fill(email);
    await page.getByLabel("Kullanıcı adı").fill(username);
    await page.getByLabel("Görünen ad").fill(displayName);
    await page.getByLabel("Şifre", { exact: true }).fill(password);
    await page.getByLabel("Şifre tekrarı").fill(password);
    await page.getByRole("checkbox", { name: /Topluluk kurallarını/u }).check();
    await page.getByRole("button", { name: "Hesap oluştur" }).click();

    const registrationStatus = page.getByRole("status", { name: "Kayıt sonucu" });
    await expect(
      registrationStatus.getByRole("heading", { level: 2, name: "Kaydın alındı" }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(registrationStatus).toContainText(CLOSED_REGISTRATION_TEXT);
    await expect(registrationStatus).not.toContainText("admin onayına gönderildi");
    await expect(registrationStatus.getByRole("link", { name: "Başlığa dön" })).toHaveAttribute(
      "href",
      seededTopic.url,
    );
    await expect(
      registrationStatus.getByRole("link", { name: "Rastgele bir başlığa git" }),
    ).toHaveAttribute("href", "/rastgele");

    const meResponse = await apiJson(page, "/api/v1/me", { method: "GET" });
    expect(meResponse.status).toBe(200);
    const readerUserId = meResponse.payload.data?.user?.id;
    expect(readerUserId).toBeTruthy();
    expect(meResponse.payload.data?.user?.writerApproved).toBe(false);

    await registrationStatus.getByRole("link", { name: "Başlığa dön" }).click();
    await expect(page).toHaveURL(
      new RegExp(`${seededTopic.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "u"),
    );
    await expect(page.getByRole("button", { name: "Hesap menüsünü aç" })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "Hesap menüsünü aç" }).click();
    await expect(page.getByRole("menuitem", { name: "Yeni başlık aç" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Favoriler" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Takip edilen başlıklar" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Takip edilen yazarlar" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Oylarım" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Entry çöp kutusu" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Yeni entry")).toHaveCount(0);
    await expect(page.getByText(CLOSED_MESSAGE, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Başlığı takip et" }).click();
    await expect(page.getByRole("button", { name: "Takibi bırak" })).toBeVisible();

    const firstArticle = page.locator("main article").first();
    await expect(firstArticle).toBeVisible();
    const bookmarkedPermalink = await firstArticle
      .locator('footer a[href^="/entry/"]')
      .first()
      .getAttribute("href");
    expect(bookmarkedPermalink).toMatch(/^\/entry\/[1-9]\d*$/u);
    await firstArticle.getByRole("button", { name: "Artı oy ver" }).click();
    await expect(firstArticle.getByRole("button", { name: "Artı oy ver" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await firstArticle.getByRole("button", { name: "Favorilere ekle" }).click();
    await expect(firstArticle.getByRole("button", { name: "Favorilerden çıkar" })).toBeVisible();
    await assertNoSeriousAccessibilityViolations(page, "reader-topic-closed");

    await page.goto("/favoriler");
    await expect(page.getByRole("heading", { level: 1, name: "Favoriler" })).toBeVisible();
    const bookmarkedCard = page.locator("main article").filter({
      has: page.locator(`footer a[href="${bookmarkedPermalink}"]`),
    });
    await expect(bookmarkedCard).toBeVisible();
    await expect(
      bookmarkedCard.getByRole("link", { name: seededTopic.title, exact: true }),
    ).toBeVisible();

    await page.goto("/takip");
    await expect(
      page.getByRole("heading", { level: 1, name: "Takip edilen başlıklar" }),
    ).toBeVisible();
    await expect(
      page.locator("main article").getByRole("link", { name: seededTopic.title, exact: true }),
    ).toBeVisible();

    await page.goto("/baslik/ac");
    await expect(page.getByText(CLOSED_MESSAGE, { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Başlık", exact: true })).toHaveCount(0);
    await assertNoSeriousAccessibilityViolations(page, "reader-baslik-ac-closed");

    await page.goto(unopenedPath);
    await expect(page.getByText(CLOSED_MESSAGE, { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "İlk entry", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ukte bırak" })).toHaveCount(0);
    await assertNoSeriousAccessibilityViolations(page, "reader-unopened-closed");

    await page.goto("/ukteler");
    await expect(
      page.getByText("Ukte bırakmak için aktif ve onaylanmış bir yazar hesabı gerekir.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Ukte bırak" })).toHaveCount(0);
    await assertNoSeriousAccessibilityViolations(page, "reader-ukteler-closed");

    // 3. Okur sunucu tarafı yazma yetki kontrolleri (gerçek oturum + CSRF + Idempotency-Key).
    const readerTopicPost = await apiJson(page, "/api/v1/topics", {
      method: "POST",
      csrf: true,
      idempotencyKey: randomUUID(),
      body: {
        title: `Okur başlık denemesi ${suffix}`,
        entryBody: `Okur hesabı ${suffix} kapalı alımda başlık açamamalıdır.`,
      },
    });
    expect(readerTopicPost.status).toBe(403);
    expect(readerTopicPost.payload.error).toMatchObject({
      code: "WRITER_APPROVAL_REQUIRED",
      message: CLOSED_MESSAGE,
    });

    const readerEntryPost = await apiJson(page, `/api/v1/topics/${seededTopic.id}/entries`, {
      method: "POST",
      csrf: true,
      idempotencyKey: randomUUID(),
      body: {
        body: `Okur hesabı ${suffix} kapalı alımda entry yazamamalıdır.`,
      },
    });
    expect(readerEntryPost.status).toBe(403);
    expect(readerEntryPost.payload.error).toMatchObject({
      code: "WRITER_APPROVAL_REQUIRED",
      message: CLOSED_MESSAGE,
    });

    const readerUktePost = await apiJson(page, "/api/v1/uktes", {
      method: "POST",
      csrf: true,
      idempotencyKey: randomUUID(),
      body: { title: `okur ukte denemesi ${suffix}` },
    });
    expect(readerUktePost.status).toBe(403);
    expect(readerUktePost.payload.error).toMatchObject({
      code: "WRITER_APPROVAL_REQUIRED",
      message: CLOSED_MESSAGE,
    });

    // 4. Admin ekranı ve sunucu tarafı WRITER_INTAKE_CLOSED koruması.
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await adminPage.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.232" });
    await adminPage.goto("/giris");
    await adminPage.getByLabel("E-posta").fill("admin@local.test");
    await adminPage
      .getByLabel("Şifre")
      .fill(process.env.DEMO_PASSWORD ?? "change-this-demo-password");
    await adminPage.getByRole("button", { name: "Giriş yap" }).click();
    await expect(adminPage.getByRole("button", { name: "Hesap menüsünü aç" })).toBeVisible({
      timeout: 20_000,
    });

    await adminPage.goto(`/moderasyon/kullanicilar?q=${encodeURIComponent(username)}`);
    const userCard = adminPage.locator("article").filter({ hasText: `@${username}` });
    await expect(userCard).toContainText("OKUR");
    await expect(userCard).not.toContainText("YAZAR ONAYI BEKLİYOR");
    await expect(
      userCard.getByRole("button", { name: "Yazarlığı onayla", exact: true }),
    ).toHaveCount(0);
    await assertNoSeriousAccessibilityViolations(adminPage, "admin-users-closed");

    const approveResponse = await apiJson(
      adminPage,
      `/api/v1/admin/users/${readerUserId}/approve-writer`,
      {
        method: "POST",
        csrf: true,
        idempotencyKey: randomUUID(),
        body: { reason: "Kapalı yazar alımı sunucu yetki doğrulaması." },
      },
    );
    expect(approveResponse.status).toBe(409);
    expect(approveResponse.payload.error).toMatchObject({
      code: "WRITER_INTAKE_CLOSED",
      message: CLOSED_MESSAGE,
    });
    await adminContext.close();

    // 5. Mevcut onaylı yazar akışı kapalı alımda da çalışmaya devam eder.
    const writerContext = await browser.newContext();
    const writerPage = await writerContext.newPage();
    await writerPage.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.233" });
    await writerPage.goto("/giris");
    await writerPage.getByLabel("E-posta").fill("writer@local.test");
    await writerPage
      .getByLabel("Şifre")
      .fill(process.env.DEMO_PASSWORD ?? "change-this-demo-password");
    await writerPage.getByRole("button", { name: "Giriş yap" }).click();
    await expect(writerPage.getByRole("button", { name: "Hesap menüsünü aç" })).toBeVisible({
      timeout: 20_000,
    });
    await writerPage.getByRole("button", { name: "Hesap menüsünü aç" }).click();
    await expect(writerPage.getByRole("menuitem", { name: "Yeni başlık aç" })).toHaveAttribute(
      "href",
      "/baslik/ac",
    );
    await writerPage.keyboard.press("Escape");

    await writerPage.goto("/baslik/ac");
    await writerPage.getByRole("textbox", { name: "Başlık", exact: true }).fill(writerTopicTitle);
    await writerPage
      .getByRole("textbox", { name: "İlk entry", exact: true })
      .fill(writerFirstEntry);
    await writerPage.getByRole("button", { name: "Başlığı oluştur" }).click();
    await expect(writerPage).toHaveURL(/\/baslik\/[^/?]+--[1-9]\d*$/u, { timeout: 20_000 });
    await expect(
      writerPage.getByRole("heading", { level: 1, name: writerTopicTitle }),
    ).toBeVisible();
    await expect(writerPage.getByText(writerFirstEntry, { exact: true })).toBeVisible();

    await writerPage.getByLabel("Yeni entry").fill(writerSecondEntry);
    await writerPage.getByRole("button", { name: "Entry ekle" }).click();
    await expect(writerPage.locator("main").getByRole("status")).toContainText("Entry eklendi.");
    await expect(writerPage.getByText(writerSecondEntry, { exact: true })).toBeVisible();

    await writerPage.goto("/ukteler");
    await writerPage.getByLabel("Hangi başlıkta yazı okumak istersiniz?").fill(writerUkteTitle);
    await writerPage.getByRole("button", { name: "Ukte bırak" }).click();
    await expect(writerPage.locator("main").getByRole("status")).toContainText("Ukte bırakıldı.");
    const writerUkteRow = writerPage.locator("main li").filter({
      has: writerPage.getByRole("heading", { level: 2, name: writerUkteTitle, exact: true }),
    });
    await expect(writerUkteRow).toBeVisible();
    await expect(
      writerUkteRow.getByRole("link", { name: "İlk entry’yi yaz", exact: true }),
    ).toHaveAttribute("href", `/baslik/ac?title=${encodeURIComponent(writerUkteTitle)}`);
    await writerContext.close();

    // 6. Kapalı alımda okur ve misafir ukte satırında yazma bağlantısı görmez; oturumu düşen okur listesine döner.
    await page.goto("/ukteler");
    const readerUkteRow = page.locator("main li").filter({
      has: page.getByRole("heading", { level: 2, name: writerUkteTitle, exact: true }),
    });
    await expect(readerUkteRow).toBeVisible();
    await expect(
      readerUkteRow.getByRole("link", { name: "İlk entry’yi yaz", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: "İlk entry’yi yaz", exact: true })).toHaveCount(0);

    await page.context().clearCookies();
    await page.goto("/ukteler");
    const guestUkteRow = page.locator("main li").filter({
      has: page.getByRole("heading", { level: 2, name: writerUkteTitle, exact: true }),
    });
    await expect(guestUkteRow).toBeVisible();
    await expect(
      guestUkteRow.getByRole("link", { name: "İlk entry’yi yaz", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: "İlk entry’yi yaz", exact: true })).toHaveCount(0);

    await page.goto("/takip/yazarlar?page=2");
    await expect(page).toHaveURL(/\/giris\?next=%2Ftakip%2Fyazarlar%3Fpage%3D2$/u);

    await page.goto("/favoriler");
    await expect(page).toHaveURL(/\/giris\?next=%2Ffavoriler$/u);
    await page.getByLabel("E-posta").fill(email);
    await page.getByLabel("Şifre").fill(password);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/favoriler$/u, { timeout: 20_000 });
    await expect(
      page.locator("main article").filter({
        has: page.locator(`footer a[href="${bookmarkedPermalink}"]`),
      }),
    ).toBeVisible();
  });
});

test.describe("@mobile closed writer intake reader journey", () => {
  test("registers a reader, bookmarks and follows a topic, and refinds them on mobile", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now().toString(36);
    const email = `e2e-closed-m-${suffix}@example.test`;
    const username = `okur_m_${suffix}`;
    const displayName = `Okur M ${suffix}`;
    const password = "OkurParola12345";

    await page.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.241" });
    await page.goto("/kayit");
    await assertNoSeriousAccessibilityViolations(page, "mobile-kayit-closed");

    const seededTopic = await getFirstSeededTopic(page);

    await page.goto(`${seededTopic.url}?window=24h`);
    const windowMenu = page.getByRole("navigation", { name: "Zaman penceresi" });
    await windowMenu.locator("summary").filter({ hasText: "son 24 saat" }).click();
    await windowMenu.getByRole("link", { name: "tümü", exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`${seededTopic.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "u"),
    );
    await expect(page.locator("main")).toContainText(TOPIC_GUEST_CLOSED_COPY);
    await page
      .locator("main")
      .getByRole("link", { name: "Okur olarak kayıt ol", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(
        `/kayit\\?next=${encodeURIComponent(seededTopic.url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        "u",
      ),
    );

    await page.getByLabel("E-posta").fill(email);
    await page.getByLabel("Kullanıcı adı").fill(username);
    await page.getByLabel("Görünen ad").fill(displayName);
    await page.getByLabel("Şifre", { exact: true }).fill(password);
    await page.getByLabel("Şifre tekrarı").fill(password);
    await page.getByRole("checkbox", { name: /Topluluk kurallarını/u }).check();
    await page.getByRole("button", { name: "Hesap oluştur" }).click();

    const registrationStatus = page.getByRole("status", { name: "Kayıt sonucu" });
    await expect(registrationStatus).toContainText(CLOSED_REGISTRATION_TEXT, { timeout: 20_000 });
    await expect(registrationStatus.getByRole("link", { name: "Başlığa dön" })).toHaveAttribute(
      "href",
      seededTopic.url,
    );
    await registrationStatus.getByRole("link", { name: "Başlığa dön" }).click();
    await expect(page).toHaveURL(
      new RegExp(`${seededTopic.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "u"),
    );
    await expect(page.getByRole("button", { name: "Hesap menüsünü aç" })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "Hesap menüsünü aç" }).click();
    await expect(page.getByRole("menuitem", { name: "Yeni başlık aç" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Favoriler" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Yeni entry")).toHaveCount(0);
    await expect(page.getByText(CLOSED_MESSAGE, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Başlığı takip et" }).click();
    await expect(page.getByRole("button", { name: "Takibi bırak" })).toBeVisible();

    const firstArticle = page.locator("main article").first();
    await expect(firstArticle).toBeVisible();
    const bookmarkedPermalink = await firstArticle
      .locator('footer a[href^="/entry/"]')
      .first()
      .getAttribute("href");
    expect(bookmarkedPermalink).toMatch(/^\/entry\/[1-9]\d*$/u);
    await firstArticle.getByRole("button", { name: "Favorilere ekle" }).click();
    await expect(firstArticle.getByRole("button", { name: "Favorilerden çıkar" })).toBeVisible();
    await assertNoSeriousAccessibilityViolations(page, "mobile-topic-closed");

    await page.goto("/favoriler");
    await expect(page.getByRole("heading", { level: 1, name: "Favoriler" })).toBeVisible();
    const bookmarkedCard = page.locator("main article").filter({
      has: page.locator(`footer a[href="${bookmarkedPermalink}"]`),
    });
    await expect(bookmarkedCard).toBeVisible();
    await expect(
      bookmarkedCard.getByRole("link", { name: seededTopic.title, exact: true }),
    ).toBeVisible();
    await assertNoSeriousAccessibilityViolations(page, "mobile-favoriler-closed");

    await page.goto("/takip");
    await expect(
      page.getByRole("heading", { level: 1, name: "Takip edilen başlıklar" }),
    ).toBeVisible();
    await expect(
      page.locator("main article").getByRole("link", { name: seededTopic.title, exact: true }),
    ).toBeVisible();
    await assertNoSeriousAccessibilityViolations(page, "mobile-takip-closed");

    await page.context().clearCookies();
    await page.goto("/favoriler");
    await expect(page).toHaveURL(/\/giris\?next=%2Ffavoriler$/u);
    await page.getByLabel("E-posta").fill(email);
    await page.getByLabel("Şifre").fill(password);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/favoriler$/u, { timeout: 20_000 });
    await expect(
      page.locator("main article").filter({
        has: page.locator(`footer a[href="${bookmarkedPermalink}"]`),
      }),
    ).toBeVisible();
  });
});
