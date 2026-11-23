/**
 * Интеграционные тесты ядра на реальной БД (testcontainers).
 * Запуск: bun run test:integration (нужен Docker).
 */
import { beforeEach, describe, expect, it } from "bun:test";
import { createApp } from "../app";
import { prisma } from "../db";
import { authHeader, resetDb, seedBase } from "../test/db";

const RUN = !!process.env.RUN_DB_TESTS;

describe.skipIf(!RUN)("CRUD ядра CRM", () => {
  const app = createApp({ logger: false, audit: false });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  it("без токена — 401", async () => {
    const res = await app.request("/api/deals");
    expect(res.status).toBe(401);
  });

  it("создание сделки: сумма считается на сервере из позиций", async () => {
    const { clientId, productA } = await seedBase(prisma);
    const headers = {
      ...(await authHeader("MANAGER")),
      "Content-Type": "application/json",
    };
    const res = await app.request("/api/deals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Тестовая сделка",
        clientId,
        discount: 100,
        // цена не передана — берётся из каталога (1000 × 2 − 100 = 1900)
        items: [{ productId: productA.id, quantity: 2 }],
      }),
    });
    expect(res.status).toBe(201);
    const deal: any = await res.json();
    expect(deal.amount).toBe(1900);
    expect(deal.stage.kind).toBe("OPEN");
    expect(deal.pipeline.name).toBe("Продажи");
  });

  it("перемещение в финальный этап ставит closedAt и причину отказа", async () => {
    const { clientId, stages } = await seedBase(prisma);
    const source = await prisma.leadSource.create({
      data: { name: "Рекомендация" },
    });
    const headers = {
      ...(await authHeader("MANAGER")),
      "Content-Type": "application/json",
    };
    const created = await app.request("/api/deals", {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Сделка",
        clientId,
        sourceId: source.id,
        amount: 5000,
      }),
    });
    const deal: any = await created.json();
    expect(deal.amount).toBe(5000); // без позиций — сумма вручную

    const moved = await app.request(`/api/deals/${deal.id}/stage`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        stageId: (stages as any).LOST.id,
        lostReason: "Дорого",
      }),
    });
    expect(moved.status).toBe(200);
    const lost: any = await moved.json();
    expect(lost.closedAt).not.toBeNull();
    expect(lost.lostReason).toBe("Дорого");
  });

  it("клиент с сделками не удаляется (409)", async () => {
    const { clientId } = await seedBase(prisma);
    const headers = {
      ...(await authHeader("ADMIN")),
      "Content-Type": "application/json",
    };
    await app.request("/api/deals", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Сделка", clientId, amount: 1 }),
    });
    const res = await app.request(`/api/clients/${clientId}`, {
      method: "DELETE",
      headers,
    });
    expect(res.status).toBe(409);
  });

  it("дубль клиента по телефону в другом формате — 409", async () => {
    await seedBase(prisma);
    const headers = {
      ...(await authHeader("MANAGER")),
      "Content-Type": "application/json",
    };
    const first = await app.request("/api/clients", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Пётр", phone: "+7 (999) 123-45-67" }),
    });
    expect(first.status).toBe(201);
    const twin = await app.request("/api/clients", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Пётр 2", phone: "8 999 123 45 67" }),
    });
    expect(twin.status).toBe(409);
  });

  it("финальный этап воронки нельзя удалить", async () => {
    const { stages } = await seedBase(prisma);
    const headers = await authHeader("ADMIN");
    const res = await app.request(
      `/api/pipelines/stages/${(stages as any).WON.id}`,
      { method: "DELETE", headers },
    );
    expect(res.status).toBe(409);
  });

  it("вебхук инбокса: fail-closed без секрета, идемпотентность по externalMessageId", async () => {
    process.env.INBOX_WEBHOOK_SECRET = "test-secret";
    const payload = {
      channel: "TELEGRAM",
      externalId: "chat-1",
      contactName: "Гость",
      text: "Привет!",
      externalMessageId: "m-1",
    };
    const noSecret = await app.request("/api/inbox/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(noSecret.status).toBe(403);

    const send = () =>
      app.request("/api/inbox/webhook?secret=test-secret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(201); // повтор не падает
    const messages = await prisma.message.count();
    expect(messages).toBe(1); // …и не дублирует сообщение
  });

  it("EMPLOYEE не видит каталог (403), но видит сделки", async () => {
    await seedBase(prisma);
    const headers = await authHeader("EMPLOYEE");
    expect((await app.request("/api/products", { headers })).status).toBe(403);
    expect((await app.request("/api/deals", { headers })).status).toBe(200);
  });
});
