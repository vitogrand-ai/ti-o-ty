import { invalidateFeatures } from "../lib/features";
import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { CARE_KEY } from "@crmbase/shared";
import { createApp } from "../app";
import { prisma } from "../db";
import { authHeader, resetDb, seedBase } from "../test/db";
import { recordCareStage } from "../lib/customerCare";
import { ingestIncoming } from "../lib/inbox";
import { sendTelegram } from "../connectors/telegram";

describe.skipIf(!process.env.RUN_DB_TESTS)(
  "Доработка 9 — отдельная PostgreSQL",
  () => {
    const app = createApp({ logger: false, audit: false });
    let base: Awaited<ReturnType<typeof seedBase>>;
    let headers: Record<string, string>;
    let sourceId: string;
    beforeEach(async () => {
      await resetDb(prisma);
      await prisma.careJob.deleteMany();
      await prisma.careSurvey.deleteMany();
      await prisma.partner.deleteMany();
      await prisma.setting.deleteMany({
        where: {
          OR: [
            { key: { in: [CARE_KEY, "features"] } },
            { key: { startsWith: "telegram-business:" } },
          ],
        },
      });
      invalidateFeatures();
      base = await seedBase(prisma);
      sourceId = (
        await prisma.leadSource.create({ data: { name: "Рекомендация" } })
      ).id;
      headers = {
        ...(await authHeader("ADMIN")),
        "Content-Type": "application/json",
      };
    });
    const request = (
      path: string,
      body?: unknown,
      method = body === undefined ? "GET" : "POST",
      h = headers,
    ) =>
      app.request(`/api${path}`, {
        method,
        headers: h,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const deal = (extra: Record<string, unknown> = {}) =>
      prisma.deal.create({
        data: {
          title: "Тест Д9",
          pipelineId: base.pipeline.id,
          stageId: base.stages.Новая.id,
          clientId: base.clientId,
          sourceId,
          amount: 1000,
          ...extra,
        },
      });
    const partner = (name: string, isOwn = false) =>
      prisma.partner.create({ data: { name, kind: "WORKSHOP", isOwn } });

    it("загружает видео больше прежнего лимита и не публикует его как фото", async () => {
      const d = await deal();
      const fd = new FormData();
      fd.append(
        "file",
        new File([new Uint8Array(26 * 1024 * 1024)], "synthetic-video.mp4", {
          type: "video/mp4",
        }),
      );
      fd.append("kind", "BEFORE");
      const r = await app.request(`/api/deals/${d.id}/attachments`, {
        method: "POST",
        headers: await authHeader("ADMIN"),
        body: fd,
      });
      expect(r.status).toBe(201);
      const att = (await r.json()) as {
        id: string;
        size: number;
        mime: string;
      };
      expect(att.size).toBe(26 * 1024 * 1024);
      expect(att.mime).toBe("video/mp4");
      expect(
        (
          await request(
            `/deals/attachments/${att.id}`,
            { publicVisible: true },
            "PATCH",
          )
        ).status,
      ).toBe(400);
      expect(
        (await request(`/deals/attachments/${att.id}`, undefined, "DELETE"))
          .status,
      ).toBe(204);
    });
    it("принимает оплату QR и не меняет бонусный способ", async () => {
      const d = await deal();
      const r = await request(`/deals/${d.id}/payments`, {
        amount: 200,
        method: "QR",
      });
      expect(r.status).toBe(201);
      expect((await prisma.payment.findFirstOrThrow()).method).toBe("QR");
    });
    it("VIP учитывает реальные оплаты без регистрации в клубе и поддерживает ручной выбор", async () => {
      const d = await deal({ amount: 40000 });
      await prisma.payment.createMany({
        data: [
          { dealId: d.id, amount: 29999, method: "CASH" },
          { dealId: d.id, amount: 1000, method: "BONUS" },
        ],
      });
      expect(
        (
          (await (
            await request(`/revision9/clients/${base.clientId}/vip`)
          ).json()) as { isVip: boolean }
        ).isVip,
      ).toBe(false);
      await prisma.payment.create({
        data: { dealId: d.id, amount: 1, method: "QR" },
      });
      expect(
        (
          (await (
            await request(`/revision9/clients/${base.clientId}/vip`)
          ).json()) as { isVip: boolean }
        ).isVip,
      ).toBe(true);
      await request(
        `/revision9/clients/${base.clientId}/vip`,
        { value: false },
        "PATCH",
      );
      expect(
        (
          (await (
            await request(`/revision9/clients/${base.clientId}/vip`)
          ).json()) as { isVip: boolean }
        ).isVip,
      ).toBe(false);
      await request(
        `/revision9/clients/${base.clientId}/vip`,
        { value: null },
        "PATCH",
      );
      expect(
        (
          (await (await request(`/clients`)).json()) as {
            data: { isVip: boolean }[];
          }
        ).data[0].isVip,
      ).toBe(true);
    });
    it("переносит оба бонусных счёта, жалобы, запрет рассылки и телефон дубля", async () => {
      const dup = await prisma.client.create({
        data: {
          name: "Другое имя",
          phone: "+79990001122",
          phoneNorm: "79990001122",
          careOptOut: true,
        },
      });
      const a = await prisma.loyaltyAccount.create({
        data: {
          clientId: base.clientId,
          referralCode: "TIO-A",
          balance: 100,
          lifetimeSpend: 1000,
        },
      });
      const b = await prisma.loyaltyAccount.create({
        data: {
          clientId: dup.id,
          referralCode: "TIO-B",
          balance: 200,
          lifetimeSpend: 2000,
        },
      });
      await prisma.loyaltyTxn.createMany({
        data: [
          { accountId: a.id, type: "ADJUST", amount: 100, remaining: 100 },
          { accountId: b.id, type: "ADJUST", amount: 200, remaining: 200 },
        ],
      });
      await prisma.complaint.create({
        data: {
          clientId: dup.id,
          text: "Проверить качество",
          reason: "Качество",
        },
      });
      const r = await request(`/clients/${base.clientId}/merge`, {
        duplicateId: dup.id,
      });
      expect(r.status).toBe(200);
      const main = await prisma.client.findUniqueOrThrow({
        where: { id: base.clientId },
        include: { loyalty: { include: { txns: true } }, complaints: true },
      });
      expect(main.careOptOut).toBe(true);
      expect(main.phoneAliases).toContain("79990001122");
      expect(main.loyalty?.balance).toBe(300);
      expect(Number(main.loyalty?.lifetimeSpend)).toBe(3000);
      expect(main.loyalty?.txns.length).toBe(2);
      expect(main.loyalty?.referralAliases).toContain("TIO-B");
      expect(main.complaints.length).toBe(1);
      expect(
        (await prisma.client.findUniqueOrThrow({ where: { id: dup.id } }))
          .mergedIntoId,
      ).toBe(main.id);
      expect(
        (
          (await (await request("/clients")).json()) as {
            data: { isVip: boolean }[];
          }
        ).data.length,
      ).toBe(1);
      expect(
        (
          await request(`/clients/${base.clientId}/merge`, {
            duplicateId: dup.id,
          })
        ).status,
      ).toBe(409);
    });
    it("не объединяет реферальный цикл и сохраняет оба счёта при отказе", async () => {
      const dup = await prisma.client.create({ data: { name: "Дубль" } });
      const a = await prisma.loyaltyAccount.create({
        data: { clientId: base.clientId, referralCode: "TIO-A" },
      });
      await prisma.loyaltyAccount.create({
        data: { clientId: dup.id, referralCode: "TIO-B", referredById: a.id },
      });
      expect(
        (
          await request(`/clients/${base.clientId}/merge`, {
            duplicateId: dup.id,
          })
        ).status,
      ).toBe(409);
      expect(await prisma.loyaltyAccount.count()).toBe(2);
    });
    it("сохраняет затраты обоих цехов и показывает их в отчёте партнёров", async () => {
      const a = await partner("Свой цех", true),
        b = await partner("Ремонт");
      const d = await deal({
        workshopId: a.id,
        contractorSum: 100,
        acceptedAt: new Date(),
      });
      expect(
        (
          await request(`/revision9/deals/${d.id}/transfer`, {
            partnerId: b.id,
            amount: 250,
          })
        ).status,
      ).toBe(201);
      expect(
        Number(
          (await prisma.deal.findUniqueOrThrow({ where: { id: d.id } }))
            .contractorSum,
        ),
      ).toBe(350);
      const allocations = await prisma.workshopAllocation.findMany({
        where: { dealId: d.id },
      });
      expect(allocations.length).toBe(2);
      const rows = (await (
        await request("/partners?kind=WORKSHOP")
      ).json()) as {
        id: string;
        workshopCost: number;
        referralRevenue: number;
      }[];
      expect(
        rows.find((p: { id: string }) => p.id === a.id)!.workshopCost,
      ).toBe(100);
      expect(
        rows.find((p: { id: string }) => p.id === b.id)!.workshopCost,
      ).toBe(250);
      const summary = (await (await request("/analytics/summary")).json()) as {
        wonContractorSum: number;
        marginalProfit: number;
      };
      expect(summary.wonContractorSum).toBe(350);
      expect(summary.marginalProfit).toBe(650);
      const old = allocations.find((x) => x.partnerId === a.id)!;
      expect(
        (
          await request(
            `/revision9/workshops/${old.id}/cost`,
            { amount: 150 },
            "PATCH",
          )
        ).status,
      ).toBe(204);
      expect(
        Number(
          (await prisma.deal.findUniqueOrThrow({ where: { id: d.id } }))
            .contractorSum,
        ),
      ).toBe(400);
    });
    it("отсекает период отчёта и не позволяет передать в тот же цех", async () => {
      const a = await partner("Цех");
      const d = await deal({ workshopId: a.id });
      expect(
        (
          await request(`/revision9/deals/${d.id}/transfer`, {
            partnerId: a.id,
            amount: 50,
          })
        ).status,
      ).toBe(409);
      const rows = (await (
        await request("/partners?kind=WORKSHOP&from=2099-01-01&to=2099-01-31")
      ).json()) as {
        id: string;
        workshopCost: number;
        referralRevenue: number;
      }[];
      expect(rows[0].referralRevenue).toBe(0);
      expect((await request("/partners?from=не-дата")).status).toBe(400);
    });
    it("вычитает курьерские затраты по заказам, принятым за период", async () => {
      const acceptedAt = new Date("2026-12-03T10:00:00Z");
      await deal({
        acceptedAt,
        deliveryType: "Курьер",
        pickupCost: 125.25,
        deliveryCost: 200.5,
        contractorSum: 250,
      });
      await deal({ acceptedAt, deliveryType: "Яндекс", deliveryCost: 174.25 });
      await deal({ acceptedAt, deliveryType: "СДЭК", deliveryCost: 900 });
      await deal({ acceptedAt, deliveryType: "Курьер" });
      await deal({
        acceptedAt,
        stageId: base.stages.LOST.id,
        deliveryType: "Курьер",
        deliveryCost: 900,
      });
      await deal({
        acceptedAt: new Date("2026-11-30T10:00:00Z"),
        deliveryType: "Яндекс",
        deliveryCost: 900,
      });
      await prisma.expense.create({
        data: { period: "2026-12", category: "Аренда", amount: 300 },
      });

      const response = await request(
        "/analytics/summary?from=2026-12-01&to=2026-12-31",
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        wonAmount: 4000,
        wonContractorSum: 250,
        expensesSum: 300,
        courierCostsSum: 500,
        profit: 2950,
        marginalProfit: 3750,
      });
    });

    it("не считает обращение до оценки; записывает оценку даже при выключенных рассылках", async () => {
      const d = await deal();
      expect(
        (
          (await (await request("/analytics/summary")).json()) as {
            leadsCount: number;
          }
        ).leadsCount,
      ).toBe(0);
      const assessment = await prisma.stage.create({
        data: {
          pipelineId: base.pipeline.id,
          name: "Оценка работ",
          position: 2,
        },
      });
      expect(
        (
          (await (await request("/analytics/summary")).json()) as {
            leadsCount: number;
          }
        ).leadsCount,
      ).toBe(0);
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.deal.update({
          where: { id: d.id },
          data: { stageId: assessment.id },
        });
        await recordCareStage(tx, d.id, assessment.id, now);
      });
      expect(
        (
          await prisma.deal.findUniqueOrThrow({ where: { id: d.id } })
        ).assessmentAt?.toISOString(),
      ).toBe(now.toISOString());
      expect(
        (
          (await (await request("/analytics/summary")).json()) as {
            leadsCount: number;
          }
        ).leadsCount,
      ).toBe(1);
    });
    it("не дублирует доставку; обновляет адрес до выезда и показывает без даты", async () => {
      await prisma.setting.create({
        data: { key: "features", value: { delivery: true } },
      });
      invalidateFeatures();
      const d = await deal({ deliveryAddress: "Тестовая улица 1" });
      const r = await request("/delivery?date=2026-11-22");
      expect(r.status).toBe(200);
      expect(((await r.json()) as unknown[]).length).toBe(1);
      expect(
        ((await (await request("/delivery?month=2026-11")).json()) as unknown[])
          .length,
      ).toBe(0);
      await request("/delivery");
      expect(await prisma.delivery.count()).toBe(1);
      await prisma.deal.update({
        where: { id: d.id },
        data: { deliveryAddress: "Тестовая улица 2" },
      });
      await request("/delivery");
      expect((await prisma.delivery.findFirstOrThrow()).address).toBe(
        "Тестовая улица 2",
      );
      await prisma.delivery.updateMany({ data: { status: "DONE" } });
      await prisma.deal.update({
        where: { id: d.id },
        data: { deliveryAddress: "Тестовая улица 3" },
      });
      await request("/delivery");
      expect((await prisma.delivery.findFirstOrThrow()).address).toBe(
        "Тестовая улица 2",
      );
    });
    it("очередь не стирает уточнённый вручную контакт курьера", async () => {
      await prisma.setting.create({
        data: { key: "features", value: { delivery: true } },
      });
      invalidateFeatures();
      const d = await deal({ deliveryAddress: "Адрес заказа" });
      await request("/delivery");
      const task = await prisma.delivery.findFirstOrThrow();
      expect(
        (
          await request(
            `/delivery/${task.id}`,
            {
              dealId: d.id,
              kind: "DELIVERY",
              address: "Уточнённый адрес",
              contact: "Другой контакт",
            },
            "PUT",
          )
        ).status,
      ).toBe(200);
      await request("/delivery");
      const updated = await prisma.delivery.findUniqueOrThrow({
        where: { id: task.id },
      });
      expect(updated.address).toBe("Уточнённый адрес");
      expect(updated.contact).toBe("Другой контакт");
      expect(await prisma.delivery.count()).toBe(1);
    });
    it("при выключенной доставке не создаёт задания", async () => {
      await deal({ deliveryAddress: "Тестовый адрес" });
      expect((await request("/delivery")).status).toBe(404);
      expect(await prisma.delivery.count()).toBe(0);
    });
    it("не даёт курьеру VIP, слияние и затраты чужих заказов", async () => {
      const h = {
        ...(await authHeader("COURIER")),
        "Content-Type": "application/json",
      };
      expect(
        (
          await request(
            `/revision9/clients/${base.clientId}/vip`,
            undefined,
            "GET",
            h,
          )
        ).status,
      ).toBe(403);
      expect(
        (await request(`/revision9/deals/no/workshops`, undefined, "GET", h))
          .status,
      ).toBe(403);
      expect(
        (
          await request(
            `/clients/${base.clientId}/merge`,
            { duplicateId: "no" },
            "POST",
            h,
          )
        ).status,
      ).toBe(403);
    });
    it("создаёт смены и отклоняет пересечение и обратное время", async () => {
      const user = await prisma.user.findFirstOrThrow();
      const shift = {
        userId: user.id,
        startsAt: "2026-11-22T07:00:00Z",
        endsAt: "2026-11-22T15:00:00Z",
      };
      expect((await request("/revision9/shifts", shift)).status).toBe(201);
      expect((await request("/revision9/shifts", shift)).status).toBe(409);
      expect(
        (
          await request("/revision9/shifts", {
            ...shift,
            endsAt: "2026-11-22T06:00:00Z",
          })
        ).status,
      ).toBe(400);
    });
    it("сохраняет автора предложения и не уведомляет повторно о том же комментарии", async () => {
      const r = await request("/revision8/feedback", {
        text: "Предлагаю улучшить приёмку",
        kind: "SUGGESTION",
      });
      expect(r.status).toBe(201);
      expect(
        ((await r.json()) as { authorName: string }).authorName,
      ).toBeTruthy();
      const d = await deal();
      const items = [
        {
          label: "Изделие",
          status: "GRAY",
          note: "Нужно согласовать результат",
        },
      ];
      const w = await request(`/workshop/${d.id}`, { items }, "PATCH");
      expect(w.status).toBe(200);
      const count = await prisma.staffNotification.count();
      expect(count).toBeGreaterThan(0);
      await request(`/workshop/${d.id}`, { items }, "PATCH");
      expect(await prisma.staffNotification.count()).toBe(count);
    });
    it("мастер читает только свои уведомления", async () => {
      const admin = await prisma.user.findFirstOrThrow();
      const n = await prisma.staffNotification.create({
        data: {
          userId: admin.id,
          key: "private",
          kind: "TEST",
          title: "Тест",
          text: "Личное",
        },
      });
      const h = {
        ...(await authHeader("MASTER_CLEAN")),
        "Content-Type": "application/json",
      };
      expect(
        await (
          await request("/revision9/notifications", undefined, "GET", h)
        ).json(),
      ).toEqual([]);
      await request(`/revision9/notifications/${n.id}/read`, {}, "PATCH", h);
      expect(
        (
          await prisma.staffNotification.findUniqueOrThrow({
            where: { id: n.id },
          })
        ).readAt,
      ).toBeNull();
    });
    it("хранит исправления исходящих Telegram без дубликата и непрочитанных", async () => {
      const input = {
        channel: "TELEGRAM" as const,
        externalId: "999",
        text: "Исходящее",
        externalMessageId: "1",
        direction: "OUT" as const,
      };
      await ingestIncoming(input);
      await ingestIncoming({ ...input, text: "Исправлено", edited: true });
      expect(await prisma.message.count()).toBe(1);
      expect((await prisma.message.findFirstOrThrow()).text).toBe("Исправлено");
      expect((await prisma.conversation.findFirstOrThrow()).unread).toBe(0);
    });
    it("не переподключает Telegram к чужому бизнес-аккаунту", async () => {
      await prisma.conversation.create({
        data: {
          channel: "TELEGRAM",
          externalId: "999",
          tgBusinessConnId: "old",
        },
      });
      await prisma.setting.createMany({
        data: [
          {
            key: "telegram-business:old",
            value: { id: "old", ownerId: 1, enabled: false, canReply: false },
          },
          {
            key: "telegram-business:other",
            value: { id: "other", ownerId: 2, enabled: true, canReply: true },
          },
        ],
      });
      const oldToken = process.env.TELEGRAM_BOT_TOKEN;
      process.env.TELEGRAM_BOT_TOKEN = "synthetic-test-token";
      const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: false,
            description: "Bad Request: BUSINESS_PEER_INVALID",
          }),
          { status: 400 },
        ),
      );
      try {
        await expect(sendTelegram("999", "Тест")).rejects.toThrow(
          "Telegram не разрешает",
        );
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      } finally {
        fetchSpy.mockRestore();
        if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = oldToken;
      }
    });

    it("технолог получает новое поступление, а признаки обработки видны цеху", async () => {
      await authHeader("TECHNOLOGIST");
      const d = await deal();
      await prisma.dealItem.create({
        data: {
          dealId: d.id,
          productId: base.productA.id,
          itemName: "Ботинки",
          quantity: 1,
          price: 1000,
          lineTotal: 1000,
          selfCleaned: true,
          repaired: true,
          painted: true,
        },
      });
      const stage = await prisma.stage.create({
        data: {
          pipelineId: base.pipeline.id,
          name: "Цех",
          position: 3,
          isWorkshop: true,
        },
      });
      await prisma.$transaction((tx) =>
        recordCareStage(tx, d.id, stage.id, new Date()),
      );
      expect(
        await prisma.staffNotification.count({
          where: { userId: "test-user-technologist", kind: "WORKSHOP_ARRIVAL" },
        }),
      ).toBe(1);
      const view = (await (await request(`/workshop/${d.id}`)).json()) as {
        items: { selfCleaned: boolean; repaired: boolean; painted: boolean }[];
      };
      expect(view.items[0]?.selfCleaned).toBe(true);
      expect(view.items[0]?.repaired).toBe(true);
      expect(view.items[0]?.painted).toBe(true);
    });
    it("старая форма не стирает распределённые затраты", async () => {
      const a = await partner("Чистка", true),
        b = await partner("Ремонт");
      const d = await deal({ workshopId: a.id, contractorSum: 100 });
      await request(`/revision9/deals/${d.id}/transfer`, {
        partnerId: b.id,
        amount: 200,
      });
      const response = await request(
        `/deals/${d.id}`,
        {
          title: d.title,
          clientId: d.clientId,
          pipelineId: d.pipelineId,
          stageId: d.stageId,
          sourceId,
          workshopId: a.id,
          contractorSum: 0,
        },
        "PUT",
      );
      expect(response.status).toBe(409);
      expect(
        Number(
          (await prisma.deal.findUniqueOrThrow({ where: { id: d.id } }))
            .contractorSum,
        ),
      ).toBe(300);
    });
    it("объединение сохраняет ожидающие уведомления по заказу и запрет дублирующего телефона", async () => {
      const duplicate = await prisma.client.create({
        data: {
          name: "Дубль",
          phoneNorm: "79990002233",
          phone: "+79990002233",
        },
      });
      const d = await deal({ clientId: duplicate.id });
      await prisma.careJob.create({
        data: {
          key: "ready-test",
          event: "READY",
          clientId: duplicate.id,
          dealId: d.id,
          dueAt: new Date(),
        },
      });
      expect(
        (
          await request(`/clients/${base.clientId}/merge`, {
            duplicateId: duplicate.id,
          })
        ).status,
      ).toBe(200);
      const job = await prisma.careJob.findUniqueOrThrow({
        where: { key: "ready-test" },
      });
      expect(job.clientId).toBe(base.clientId);
      expect(job.status).toBe("PENDING");
      expect(
        (await request("/clients", { name: "Повтор", phone: "89990002233" }))
          .status,
      ).toBe(409);
      const incoming = await ingestIncoming({
        channel: "TELEGRAM",
        externalId: "synthetic-alias",
        contactHandle: "+79990002233",
        text: "Проверка телефона",
        externalMessageId: "1",
      });
      expect(
        (
          await prisma.conversation.findFirstOrThrow({
            where: { externalId: "synthetic-alias" },
          })
        ).clientId,
      ).toBe(base.clientId);
      const found = (await (
        await request("/clients?search=89990002233")
      ).json()) as { data: { id: string }[] };
      expect(found.data[0]?.id).toBe(base.clientId);
      expect(incoming.dealId).toBeNull();
      expect(await prisma.deal.count()).toBe(1);
      const fresh = await ingestIncoming({
        channel: "TELEGRAM",
        externalId: "new-source-notes",
        contactHandle: "+79990004455",
        text: "Первое сообщение",
        externalMessageId: "1",
      });
      expect(fresh.dealId).toBeTruthy();
      expect(
        (await prisma.deal.findUniqueOrThrow({ where: { id: fresh.dealId! } }))
          .notes,
      ).toBeNull();
    });
    it("Telegram восстанавливает только разрешённое подключение того же владельца", async () => {
      await prisma.conversation.create({
        data: {
          channel: "TELEGRAM",
          externalId: "999",
          tgBusinessConnId: "old",
        },
      });
      await prisma.setting.createMany({
        data: [
          {
            key: "telegram-business:old",
            value: { id: "old", ownerId: 1, enabled: false, canReply: false },
          },
          {
            key: "telegram-business:new",
            value: { id: "new", ownerId: 1, enabled: true, canReply: true },
          },
        ],
      });
      const oldToken = process.env.TELEGRAM_BOT_TOKEN;
      process.env.TELEGRAM_BOT_TOKEN = "synthetic-test-token";
      const calls: Record<string, unknown>[] = [];
      const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
        Object.assign(
          async (
            _url: Parameters<typeof fetch>[0],
            init?: Parameters<typeof fetch>[1],
          ) => {
            calls.push(JSON.parse(String(init?.body)));
            return calls.length === 1
              ? Response.json(
                  { ok: false, description: "BUSINESS_PEER_INVALID" },
                  { status: 400 },
                )
              : Response.json({ ok: true, result: { message_id: 321 } });
          },
          { preconnect: fetch.preconnect },
        ),
      );
      try {
        expect(await sendTelegram("999", "Тест")).toEqual({
          externalId: "321",
        });
        expect(calls[1]?.business_connection_id).toBe("new");
      } finally {
        fetchSpy.mockRestore();
        if (oldToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
        else process.env.TELEGRAM_BOT_TOKEN = oldToken;
      }
    });
  },
);
