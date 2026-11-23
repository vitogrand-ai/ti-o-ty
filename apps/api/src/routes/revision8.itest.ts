import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { createApp } from "../app";
import { prisma } from "../db";
import { authHeader, resetDb, seedBase } from "../test/db";
import { ACQUISITION_SOURCES } from "../lib/revision8";
import { ingestIncoming } from "../lib/inbox";

const RUN = process.env.RUN_REVISION8_TESTS === "1";
if (
  RUN &&
  (!process.env.DATABASE_URL ||
    new URL(process.env.DATABASE_URL).pathname !== "/tiocrm_revision8_test")
)
  throw new Error("Нужна отдельная база tiocrm_revision8_test");
describe.skipIf(!RUN)("Доработка 8 — интеграция", () => {
  const app = createApp({ logger: false, audit: false });
  let fixture: Awaited<ReturnType<typeof seedBase>>;
  beforeEach(async () => {
    await prisma.staffFeedback.deleteMany();
    await prisma.photoAlbum.deleteMany();
    await resetDb(prisma);
    fixture = await seedBase(prisma);
    await prisma.leadSource.createMany({
      data: ACQUISITION_SOURCES.map((name) => ({ name })),
    });
    await prisma.setting.upsert({
      where: { key: "features" },
      create: { key: "features", value: { delivery: true } },
      update: { value: { delivery: true } },
    });
    // Параллельные запросы проверяют начисление, а не гонку создания тестового пользователя.
    await authHeader("ADMIN");
  });
  async function json(
    path: string,
    method: string,
    body: unknown,
    role: "ADMIN" | "MANAGER" | "EMPLOYEE" = "ADMIN",
  ) {
    return app.request("/api" + path, {
      method,
      headers: {
        ...(await authHeader(role)),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }
  async function order() {
    const source = await prisma.leadSource.findFirstOrThrow();
    const response = await json("/deals", "POST", {
      clientId: fixture.clientId,
      sourceId: source.id,
      items: [
        {
          productId: fixture.productA.id,
          quantity: 3,
          selfCleaned: true,
          repaired: true,
          painted: false,
        },
      ],
      deliveryType: "Курьер",
      deliveryAddress: "Тестовый адрес, дом 1",
    });
    expect(response.status).toBe(201);
    return response.json() as Promise<any>;
  }
  it("сохраняет историю изделия и адрес; успех начисляет 5% без ручного подключения", async () => {
    const deal = await order();
    expect(deal.items[0].selfCleaned).toBe(true);
    expect(deal.items[0].repaired).toBe(true);
    expect(deal.deliveryAddress).toBe("Тестовый адрес, дом 1");
    const result = await json("/deals/" + deal.id + "/stage", "PATCH", {
      stageId: fixture.stages.WON.id,
    });
    expect(result.status).toBe(200);
    expect(
      (
        await prisma.loyaltyAccount.findUnique({
          where: { clientId: fixture.clientId },
        })
      )?.balance,
    ).toBe(150);
    await json("/deals/" + deal.id + "/stage", "PATCH", {
      stageId: fixture.stages.WON.id,
    });
    expect(
      await prisma.loyaltyTxn.count({
        where: { dealId: deal.id, type: "EARN" },
      }),
    ).toBe(1);
  });
  it("сохраняет и очищает поле QR-кода без изменения суммы заказа", async () => {
    const deal = await order();
    const updated = await json("/deals/" + deal.id + "/payment-qr", "PATCH", {
      value: "https://bank.example.test/qa",
    });
    expect(updated.status).toBe(200);
    const saved = await prisma.deal.findUniqueOrThrow({
      where: { id: deal.id },
    });
    expect(saved.paymentQrPayload).toBe("https://bank.example.test/qa");
    expect(Number(saved.amount)).toBe(3000);
    await json("/deals/" + deal.id + "/payment-qr", "PATCH", { value: "" });
    expect(
      (await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } }))
        .paymentQrPayload,
    ).toBeNull();
  });
  it("не создаёт лид по известному контакту партнёра", async () => {
    await prisma.partner.create({
      data: { name: "Сникер клин", kind: "WORKSHOP", phoneNorm: "79111234567" },
    });
    const result = await ingestIncoming({
      channel: "TELEGRAM",
      externalId: "partner",
      contactName: "Мастер",
      contactHandle: "+7 (911) 123-45-67",
      text: "Готов заказ",
    });
    expect(await prisma.deal.count()).toBe(0);
    expect(
      (await prisma.conversation.findUnique({ where: { id: result.convo.id } }))
        ?.kind,
    ).toBe("PARTNER");
  });
  it("выдаёт конечные источники и не подменяет неизвестный источник каналом", async () => {
    await prisma.leadSource.create({ data: { name: "Telegram" } });
    const sources = await app.request("/api/sources", {
      headers: await authHeader("MANAGER"),
    });
    expect(((await sources.json()) as any[]).map((s) => s.name).sort()).toEqual(
      [...ACQUISITION_SOURCES].sort(),
    );
    await ingestIncoming({
      channel: "TELEGRAM",
      externalId: "new-client",
      contactName: "Новый клиент",
      text: "Нужна чистка",
    });
    expect((await prisma.deal.findFirst())?.sourceId).toBeNull();
  });
  it("справочник мастеров доступен менеджеру без управления учётными записями", async () => {
    const directory = await app.request("/api/users/directory", {
      headers: await authHeader("MANAGER"),
    });
    expect(directory.status).toBe(200);
    expect(JSON.stringify(await directory.json())).not.toContain(
      "passwordHash",
    );
    expect(
      (
        await app.request("/api/users", {
          headers: await authHeader("MANAGER"),
        })
      ).status,
    ).toBe(403);
  });
  it("сотрудник не может читать чужие обращения или отмечать реализацию", async () => {
    const admin = await authHeader("ADMIN");
    const employee = await authHeader("EMPLOYEE");
    const own = await app.request("/api/revision8/feedback", {
      method: "POST",
      headers: { ...employee, "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "test-user-admin",
        kind: "SUGGESTION",
        text: "Нужна полка для инструментов",
      }),
    });
    expect(own.status).toBe(201);
    const saved = (await own.json()) as any;
    expect(saved.userId).toBe("test-user-employee");
    expect(
      (
        await app.request("/api/revision8/feedback/" + saved.id, {
          method: "PATCH",
          headers: { ...employee, "Content-Type": "application/json" },
          body: '{"implemented":true}',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request("/api/revision8/feedback/" + saved.id, {
          method: "PATCH",
          headers: { ...admin, "Content-Type": "application/json" },
          body: '{"implemented":true}',
        })
      ).status,
    ).toBe(200);
  });
  it("альбом сохраняет оригинал, теги и группу; ссылка отзывается", async () => {
    const manager = await authHeader("MANAGER");
    expect(
      (
        await app.request("/api/revision8/albums", {
          headers: await authHeader("EMPLOYEE"),
        })
      ).status,
    ).toBe(403);
    const album = (await (
      await json(
        "/revision8/albums",
        "POST",
        { title: "Угги до и после" },
        "MANAGER",
      )
    ).json()) as any;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT9sAAAAASUVORK5CYII=",
      "base64",
    );
    const form = new FormData();
    form.append("file", new File([png], "before.png", { type: "image/png" }));
    form.append("tags", "#угги #чистка");
    form.append("pairKey", "Пара 1");
    form.append("kind", "BEFORE");
    const uploaded = await app.request(
      "/api/revision8/albums/" + album.id + "/photos",
      { method: "POST", headers: manager, body: form },
    );
    expect(uploaded.status).toBe(201);
    const photo = (await uploaded.json()) as any;
    expect(photo.tags).toEqual(["угги", "чистка"]);
    const share = (await (
      await json(
        "/revision8/albums/" + album.id + "/share",
        "POST",
        {},
        "MANAGER",
      )
    ).json()) as any;
    expect(
      (await app.request("/api/revision8/share/" + share.publicToken)).status,
    ).toBe(200);
    const file = await app.request(
      "/api/revision8/share/" + share.publicToken + "/photos/" + photo.id,
    );
    expect(Buffer.from(await file.arrayBuffer())).toEqual(png);
    await app.request("/api/revision8/albums/" + album.id + "/share", {
      method: "DELETE",
      headers: manager,
    });
    expect(
      (await app.request("/api/revision8/share/" + share.publicToken)).status,
    ).toBe(404);
  });
  it("клиент видит четыре этапа, квитанцию и бонусы без внутренних данных", async () => {
    const deal = await order();
    const link = (await (
      await json("/deals/" + deal.id + "/public-link", "POST", {})
    ).json()) as any;
    const html = await (
      await app.request("/api/order/" + link.publicToken)
    ).text();
    expect(html).toContain("Открыть квитанцию");
    expect(html).toContain("150 бонусов");
    expect(html).toContain("<b>Принят</b>");
    expect(html).not.toContain("Путь заказа");
    expect(html).not.toContain("contractorSum");
    expect(
      (await app.request("/api/order/" + link.publicToken + "/receipt")).status,
    ).toBe(200);
  });
  it("полный комплект уходит в Telegram оригиналами один раз при успехе", async () => {
    const previousToken = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = "qa-only-token";
    await prisma.setting.upsert({
      where: { key: "company" },
      create: { key: "company", value: { telegramGroupChatId: "-100test" } },
      update: { value: { telegramGroupChatId: "-100test" } },
    });
    const deal = await order();
    const headers = await authHeader("ADMIN");
    for (const kind of ["BEFORE", "AFTER"]) {
      const form = new FormData();
      form.append(
        "file",
        new File(["original-" + kind], kind + ".png", { type: "image/png" }),
      );
      form.append("kind", kind);
      form.append("itemLabel", "Кроссовки");
      expect(
        (
          await app.request("/api/deals/" + deal.id + "/attachments", {
            method: "POST",
            headers,
            body: form,
          })
        ).status,
      ).toBe(201);
    }
    const calls: string[] = [];
    const mock = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (url: Parameters<typeof fetch>[0]) => {
          calls.push(String(url));
          return Response.json({ ok: true, result: {} });
        },
        { preconnect: fetch.preconnect },
      ),
    );
    try {
      expect(
        (
          await json("/deals/" + deal.id + "/stage", "PATCH", {
            stageId: fixture.stages.WON.id,
          })
        ).status,
      ).toBe(200);
      expect(calls.filter((url) => url.endsWith("/sendDocument"))).toHaveLength(
        2,
      );
      expect(calls.some((url) => url.endsWith("/sendPhoto"))).toBe(false);
      const total = calls.length;
      await json("/deals/" + deal.id + "/stage", "PATCH", {
        stageId: fixture.stages.WON.id,
      });
      expect(calls.length).toBe(total);
    } finally {
      mock.mockRestore();
      if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = previousToken;
    }
  });
  it("приветственные бонусы начисляются один раз", async () => {
    const results = await Promise.all([
      json("/loyalty/welcome", "POST", {
        clientId: fixture.clientId,
        amount: 300,
      }),
      json("/loyalty/welcome", "POST", {
        clientId: fixture.clientId,
        amount: 300,
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      (
        await prisma.loyaltyAccount.findUnique({
          where: { clientId: fixture.clientId },
        })
      )?.balance,
    ).toBe(300);
  });
  it("календарь сохраняет границу месяца и ограничивает маршрут курьера", async () => {
    const deal = await order();
    await authHeader("COURIER");
    for (const [date, courierId] of [
      ["2026-02-28T20:59:00Z", "test-user-courier"],
      ["2026-02-28T21:00:00Z", "test-user-courier"],
      ["2026-02-15T12:00:00Z", null],
    ] as const)
      await prisma.delivery.create({
        data: {
          dealId: deal.id,
          kind: "DELIVERY",
          plannedAt: new Date(date),
          courierId,
          address: "Тест",
        },
      });
    const courier = await app.request("/api/delivery?month=2026-02", {
      headers: await authHeader("COURIER"),
    });
    expect((await courier.json()) as any[]).toHaveLength(1);
    const office = await app.request("/api/delivery?month=2026-02", {
      headers: await authHeader("MANAGER"),
    });
    expect((await office.json()) as any[]).toHaveLength(2);
  });
});
