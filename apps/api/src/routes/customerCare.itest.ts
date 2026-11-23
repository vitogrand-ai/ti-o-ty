import { beforeEach, afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  CARE_KEY,
  careSettings,
  SETTING_KEYS,
  companySettings,
  loyaltySettings,
} from "@crmbase/shared";
import { createApp } from "../app";
import { CONNECTORS } from "../connectors";
import { prisma } from "../db";
import { runCareJobs, scheduleCareDeal } from "../lib/customerCare";
import { ingestIncoming } from "../lib/inbox";
import { authHeader, resetDb, seedBase } from "../test/db";

describe.skipIf(!process.env.RUN_DB_TESTS)(
  "24 сценария на отдельной PostgreSQL",
  () => {
    const app = createApp({ logger: false, audit: false });
    let base: Awaited<ReturnType<typeof seedBase>>;
    let headers: Record<string, string>;
    let sourceId: string;
    const originalPublicUrl = process.env.PUBLIC_CRM_URL;
    let sendSpy: ReturnType<typeof spyOn> | undefined;
    let configuredSpy: ReturnType<typeof spyOn> | undefined;
    beforeEach(async () => {
      await resetDb(prisma);
      await prisma.careJob.deleteMany();
      await prisma.careSurvey.deleteMany();
      await prisma.setting.deleteMany({
        where: {
          key: {
            in: [
              CARE_KEY,
              SETTING_KEYS.company,
              SETTING_KEYS.notify,
              SETTING_KEYS.loyalty,
            ],
          },
        },
      });
      base = await seedBase(prisma);
      headers = {
        ...(await authHeader("ADMIN")),
        "Content-Type": "application/json",
      };
      sourceId = (
        await prisma.leadSource.create({ data: { name: "Рекомендация" } })
      ).id;
      await prisma.setting.create({
        data: {
          key: CARE_KEY,
          value: careSettings.parse({ enabled: true, npsMode: "ALL" }),
        },
      });
    });
    afterEach(async () => {
      sendSpy?.mockRestore();
      configuredSpy?.mockRestore();
      sendSpy = undefined;
      configuredSpy = undefined;
      if (originalPublicUrl === undefined) delete process.env.PUBLIC_CRM_URL;
      else process.env.PUBLIC_CRM_URL = originalPublicUrl;
      await prisma.setting.deleteMany({ where: { key: CARE_KEY } });
    });
    const request = (path: string, body: unknown, method = "POST") =>
      app.request(`/api${path}`, {
        method,
        headers,
        body: JSON.stringify(body),
      });
    const create = async (withSource = true, askReview = true) => {
      const r = await request("/deals", {
        title: "Тестовый заказ",
        clientId: base.clientId,
        amount: 1000,
        ...(withSource ? { sourceId } : {}),
        askReview,
      });
      expect(r.status).toBe(201);
      return (await r.json()) as { id: string; stageId: string };
    };
    const sending = async (extra = {}) => {
      process.env.PUBLIC_CRM_URL = "https://crm.example.test";
      await prisma.setting.update({
        where: { key: CARE_KEY },
        data: {
          value: careSettings.parse({
            enabled: true,
            sendEnabled: true,
            npsMode: "ALL",
            ...extra,
          }),
        },
      });
      await prisma.setting.upsert({
        where: { key: SETTING_KEYS.company },
        create: {
          key: SETTING_KEYS.company,
          value: companySettings.parse({
            reviewLink: "https://yandex.ru/maps/test",
          }),
        },
        update: {
          value: companySettings.parse({
            reviewLink: "https://yandex.ru/maps/test",
          }),
        },
      });
      sendSpy = spyOn(CONNECTORS.TELEGRAM, "send").mockImplementation(
        async () => {},
      );
      configuredSpy = spyOn(
        CONNECTORS.TELEGRAM,
        "isConfigured",
      ).mockReturnValue(true);
      return prisma.conversation.create({
        data: {
          channel: "TELEGRAM",
          externalId: "synthetic-chat",
          kind: "CLIENT",
          clientId: base.clientId,
        },
      });
    };
    const noon = () => {
      const d = new Date(Date.now() + 86400000);
      d.setUTCHours(9, 0, 0, 0);
      return d;
    };
    it("защищает создание, одиночный и массовый перенос; набор остаётся целым", async () => {
      const won = base.stages.WON.id;
      expect(
        (
          await request("/deals", {
            title: "Закрытый",
            clientId: base.clientId,
            stageId: won,
          })
        ).status,
      ).toBe(409);
      const a = await create(false),
        b = await create();
      expect(
        (await request(`/deals/${a.id}/stage`, { stageId: won }, "PATCH"))
          .status,
      ).toBe(409);
      expect(
        (
          await request("/deals/bulk-stage", {
            ids: [a.id, b.id],
            stageId: won,
          })
        ).status,
      ).toBe(409);
      expect(
        (await prisma.deal.findUniqueOrThrow({ where: { id: b.id } })).stageId,
      ).toBe(b.stageId);
      expect(
        (await request(`/deals/${b.id}/stage`, { stageId: won }, "PATCH"))
          .status,
      ).toBe(200);
      expect(
        (
          await request(
            `/deals/${b.id}`,
            { title: "Тестовый заказ", clientId: base.clientId, amount: 1000 },
            "PUT",
          )
        ).status,
      ).toBe(409);
    });
    it("массовый успех создаёт одну очередь, повтор не сдвигает дату и не дублирует отзыв", async () => {
      const a = await create();
      const body = { ids: [a.id], stageId: base.stages.WON.id };
      expect((await request("/deals/bulk-stage", body)).status).toBe(200);
      const before = await prisma.deal.findUniqueOrThrow({
        where: { id: a.id },
      });
      await request("/deals/bulk-stage", body);
      await scheduleCareDeal(a.id);
      const after = await prisma.deal.findUniqueOrThrow({
        where: { id: a.id },
      });
      expect(+after.closedAt!).toBe(+before.closedAt!);
      expect(
        await prisma.careJob.count({
          where: { dealId: a.id, event: "REVIEW" },
        }),
      ).toBe(1);
      expect(
        await prisma.careJob.count({
          where: { dealId: a.id, event: "LOYALTY" },
        }),
      ).toBe(1);
      const loyalty = await prisma.careJob.findUniqueOrThrow({
        where: { key: `${a.id}:LOYALTY` },
      });
      expect(+loyalty.dueAt - +after.stageEnteredAt).toBe(10 * 86400000);
      expect(await prisma.careSurvey.count({ where: { dealId: a.id } })).toBe(
        1,
      );
    });
    it("не просит отзыв без галочки", async () => {
      const a = await create(true, false);
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      expect(
        await prisma.careJob.count({
          where: { dealId: a.id, event: "REVIEW" },
        }),
      ).toBe(0);
    });
    it("отсрочка без клиента создаёт одну задачу; смена даты её обновляет", async () => {
      const convo = await prisma.conversation.create({
        data: { channel: "TELEGRAM", externalId: "test-conversation" },
      });
      const path = `/inbox/conversations/${convo.id}/snooze`;
      await request(path, {
        snoozeUntil: "2026-12-01T09:00:00Z",
        snoozeNote: "После поездки",
      });
      await request(path, {
        snoozeUntil: "2026-12-03T09:00:00Z",
        snoozeNote: "После поездки",
      });
      const tasks = await prisma.task.findMany({
        where: { conversationId: convo.id, done: false },
      });
      expect(tasks.length).toBe(1);
      expect(tasks[0].dueDate!.toISOString()).toBe("2026-12-03T09:00:00.000Z");
      await request(path, { snoozeUntil: null });
      expect(
        await prisma.task.count({
          where: { conversationId: convo.id, done: false },
        }),
      ).toBe(0);
    });
    it("не завершает клиентский диалог без источника, но отличает спам", async () => {
      const c = await prisma.conversation.create({
        data: { channel: "TELEGRAM", externalId: "lead", kind: "LEAD" },
      });
      const path = `/inbox/conversations/${c.id}/lead`;
      expect((await request(path, { leadStatus: "LOST" })).status).toBe(409);
      expect(
        (
          await request(path, {
            leadStatus: "LOST",
            sourceId,
            lostReason: "Дорого",
          })
        ).status,
      ).toBe(200);
      expect((await request(path, { sourceId: "" })).status).toBe(409);
      await request(path, { lostReason: "Выбрали конкурента" });
      expect(
        await prisma.task.count({
          where: { conversationId: c.id, done: false },
        }),
      ).toBe(1);
      expect((await request(path, { kind: "SPAM", sourceId: "" })).status).toBe(
        200,
      );
      expect(
        await prisma.task.count({
          where: { conversationId: c.id, done: false },
        }),
      ).toBe(0);
    });
    it("анкета принимает нулевую оценку один раз и ставит задачу по проблеме", async () => {
      const a = await create();
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      const s = await prisma.careSurvey.findUniqueOrThrow({
        where: { dealId: a.id },
      });
      const form = (score: string) =>
        new URLSearchParams({
          recommendation: score,
          result: "1",
          factor: "QUALITY",
          comment: "Тестовый комментарий",
        });
      for (const score of ["0", "10"])
        expect(
          (
            await app.request(`/api/care-survey/${s.token}`, {
              method: "POST",
              body: form(score),
            })
          ).status,
        ).toBe(200);
      const saved = await prisma.careSurvey.findUniqueOrThrow({
        where: { id: s.id },
      });
      expect(saved.recommendation).toBe(0);
      expect(
        (
          await prisma.client.findUniqueOrThrow({
            where: { id: base.clientId },
          })
        ).npsScore,
      ).toBe(0);
      expect(
        await prisma.task.count({ where: { careKey: `survey:${s.id}` } }),
      ).toBe(1);
      expect((await app.request("/api/care-survey/unknown")).status).toBe(404);
    });
    it("повторное планирование оценки не закрывает текущие задачи", async () => {
      const a = await create();
      await prisma.setting.update({
        where: { key: CARE_KEY },
        data: {
          value: careSettings.parse({
            enabled: true,
            assessmentStageId: a.stageId,
          }),
        },
      });
      await scheduleCareDeal(a.id);
      await scheduleCareDeal(a.id);
      const tasks = await prisma.task.findMany({
        where: { dealId: a.id, careKey: { startsWith: "stage:" } },
      });
      expect(tasks.length).toBe(2);
      expect(tasks.every((t) => !t.done)).toBe(true);
      expect(+tasks[1].dueDate! - +tasks[0].dueDate!).toBe(3 * 86400000);
    });
    it("при выключенной отправке сообщения остаются в очереди", async () => {
      const a = await create();
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      const now = new Date(Date.now() + 86400000);
      now.setUTCHours(9, 0, 0, 0);
      expect(await runCareJobs(now)).toBe(0);
      expect(
        (
          await prisma.careJob.findUniqueOrThrow({
            where: { key: `${a.id}:REVIEW` },
          })
        ).status,
      ).toBe("PENDING");
    });
    it("отправляет отзыв один раз через коннектор и сохраняет факт доставки", async () => {
      const c = await sending();
      const a = await create();
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      const now = noon();
      await runCareJobs(now);
      await runCareJobs(now);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const job = await prisma.careJob.findUniqueOrThrow({
        where: { key: `${a.id}:REVIEW` },
      });
      expect(job.status).toBe("SENT");
      expect(job.text).toContain("300 бонусных");
      expect(job.text).toContain("https://yandex.ru/maps/test");
      expect(
        await prisma.message.count({
          where: {
            conversationId: c.id,
            direction: "OUT",
            deliveryState: "SENT",
          },
        }),
      ).toBe(1);
    });
    it("ошибка канала не становится отправкой и не повторяется бесконтрольно", async () => {
      await sending();
      sendSpy!.mockImplementation(async () => {
        throw new Error("Сбой тестового провайдера");
      });
      const a = await create();
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      await runCareJobs(noon());
      await runCareJobs(noon());
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const job = await prisma.careJob.findUniqueOrThrow({
        where: { key: `${a.id}:REVIEW` },
      });
      expect(job.status).toBe("FAILED");
      expect(await prisma.message.count({ where: { direction: "OUT" } })).toBe(
        0,
      );
      expect(
        await prisma.task.count({
          where: { careKey: `error:${job.id}`, done: false },
        }),
      ).toBe(1);
    });
    it("отказ от сообщений блокирует автоматическую отправку во всех диалогах клиента", async () => {
      const c = await sending();
      await request(
        `/customer-care/preferences/${c.id}`,
        { optOut: true },
        "PUT",
      );
      const a = await create();
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      await runCareJobs(noon());
      expect(sendSpy).not.toHaveBeenCalled();
      expect(
        (
          await prisma.careJob.findUniqueOrThrow({
            where: { key: `${a.id}:REVIEW` },
          })
        ).status,
      ).toBe("CANCELLED");
    });
    it("неквал может быть открытым этапом; одно приглашение на клиента", async () => {
      await sending();
      const a = await create();
      const junk = await prisma.stage.create({
        data: {
          name: "Неквал",
          kind: "OPEN",
          isJunk: true,
          pipelineId: base.stages.WON.pipelineId,
          position: 50,
        },
      });
      await request(`/deals/${a.id}/stage`, { stageId: junk.id }, "PATCH");
      await scheduleCareDeal(a.id);
      await runCareJobs(noon());
      await runCareJobs(noon());
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(
        (
          await prisma.careJob.findUniqueOrThrow({
            where: { key: `${base.clientId}:TELEGRAM` },
          })
        ).status,
      ).toBe("SENT");
    });
    it("фото по умолчанию закрыто; публикация оставляет один кадр каждого типа", async () => {
      const a = await create();
      const attach = (name: string) =>
        prisma.dealAttachment.create({
          data: {
            dealId: a.id,
            name,
            path: "synthetic.jpg",
            mime: "image/jpeg",
            size: 1,
            kind: "BEFORE",
          },
        });
      const first = await attach("До 1"),
        second = await attach("До 2");
      expect(first.publicVisible).toBe(false);
      expect(
        (
          await request(
            `/deals/attachments/${first.id}`,
            { publicVisible: true },
            "PATCH",
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await request(
            `/deals/attachments/${second.id}`,
            { publicVisible: true },
            "PATCH",
          )
        ).status,
      ).toBe(200);
      expect(
        await prisma.dealAttachment.count({
          where: { dealId: a.id, publicVisible: true },
        }),
      ).toBe(1);
      const file = await prisma.dealAttachment.create({
        data: {
          dealId: a.id,
          name: "Служебный",
          path: "note.svg",
          mime: "image/svg+xml",
          size: 1,
          kind: "AFTER",
        },
      });
      expect(
        (
          await request(
            `/deals/attachments/${file.id}`,
            { publicVisible: true },
            "PATCH",
          )
        ).status,
      ).toBe(400);
    });
    it("приёмка создаёт ссылку и отправляет её без привязки к финансовой выручке", async () => {
      const a = await create();
      await sending({ acceptedStageId: a.stageId });
      await scheduleCareDeal(a.id);
      await runCareJobs(noon());
      const d = await prisma.deal.findUniqueOrThrow({ where: { id: a.id } });
      expect(d.acceptedAt).toBeNull();
      expect(d.careAcceptedAt).not.toBeNull();
      expect(d.publicToken).not.toBeNull();
      const job = await prisma.careJob.findUniqueOrThrow({
        where: { key: `${a.id}:ACCEPTED` },
      });
      expect(job.status).toBe("SENT");
      expect(job.text).toContain(`/o/${d.publicToken}`);
    });
    it("напоминание забрать отсчитывает три дня от доставки сообщения о готовности", async () => {
      const a = await create();
      await sending({ readyStageId: a.stageId });
      await scheduleCareDeal(a.id);
      const now = noon();
      await runCareJobs(now);
      const job = await prisma.careJob.findUniqueOrThrow({
        where: { key: `${a.id}:PICKUP` },
      });
      expect(job.status).toBe("PENDING");
      expect(+job.dueAt - +now).toBe(3 * 86400000);
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      await runCareJobs(new Date(+now + 3 * 86400000));
      expect(
        (await prisma.careJob.findUniqueOrThrow({ where: { id: job.id } }))
          .status,
      ).toBe("CANCELLED");
    });
    it("предупреждает только о непотраченном остатке конкретной партии", async () => {
      await sending();
      const a = await create();
      await prisma.deal.update({
        where: { id: a.id },
        data: { acceptedAt: new Date() },
      });
      const now = noon();
      const account = await prisma.loyaltyAccount.create({
        data: {
          clientId: base.clientId,
          referralCode: "TIO-TEST",
          balance: 35,
        },
      });
      await prisma.loyaltyTxn.create({
        data: {
          accountId: account.id,
          type: "ADJUST",
          amount: 100,
          remaining: 35,
          expiresAt: new Date(+now + 29 * 86400000),
        },
      });
      await runCareJobs(now);
      await runCareJobs(now);
      const job = await prisma.careJob.findFirstOrThrow({
        where: { event: "EXPIRY" },
      });
      expect(job.status).toBe("SENT");
      expect(job.text).toContain("35 ваших бонусов");
      expect(job.text).not.toContain("100 ваших бонусов");
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });
    it("параллельная правка источника и завершение не нарушают обязательность источника", async () => {
      const a = await create();
      const results = await Promise.all([
        request(
          `/deals/${a.id}`,
          {
            title: "Тест",
            clientId: base.clientId,
            sourceId: "",
            amount: 1000,
          },
          "PUT",
        ),
        request(
          `/deals/${a.id}/stage`,
          { stageId: base.stages.WON.id },
          "PATCH",
        ),
      ]);
      const d = await prisma.deal.findUniqueOrThrow({
        where: { id: a.id },
        include: { stage: true },
      });
      expect(results.some((r) => r.status === 409)).toBe(true);
      expect(d.stage.kind !== "WON" || !!d.sourceId).toBe(true);
    });
    it("оценка переходит в ждуны через 10 дней только без принятой вещи и будущего плана", async () => {
      const a = await create(),
        b = await create();
      const waiting = await prisma.stage.create({
        data: {
          name: "Ждуны",
          kind: "OPEN",
          pipelineId: base.stages.WON.pipelineId,
          position: 2,
        },
      });
      await prisma.setting.update({
        where: { key: CARE_KEY },
        data: {
          value: careSettings.parse({
            enabled: true,
            assessmentStageId: a.stageId,
            waitingStageId: waiting.id,
          }),
        },
      });
      const now = noon();
      await prisma.deal.updateMany({
        where: { id: { in: [a.id, b.id] } },
        data: { stageEnteredAt: new Date(+now - 11 * 86400000) },
      });
      await prisma.task.create({
        data: {
          dealId: b.id,
          title: "Позвонить в согласованную дату",
          dueDate: new Date(+now + 5 * 86400000),
        },
      });
      await scheduleCareDeal(a.id);
      await scheduleCareDeal(b.id);
      await runCareJobs(now);
      expect(
        (await prisma.deal.findUniqueOrThrow({ where: { id: a.id } })).stageId,
      ).toBe(waiting.id);
      expect(
        (await prisma.deal.findUniqueOrThrow({ where: { id: b.id } })).stageId,
      ).toBe(b.stageId);
      const tasks = await prisma.task.findMany({
        where: { dealId: a.id, done: false, careKey: { startsWith: "stage:" } },
      });
      expect(tasks.length).toBe(2);
      expect(tasks.every((t) => +t.dueDate! >= +now + 10 * 86400000)).toBe(
        true,
      );
    });
    it("заявка из канала получает напоминания при автоматическом создании на этапе оценки", async () => {
      const stage = base.stages.Новая;
      await prisma.setting.update({
        where: { key: CARE_KEY },
        data: {
          value: careSettings.parse({
            enabled: true,
            assessmentStageId: stage.id,
          }),
        },
      });
      const incoming = await ingestIncoming({
        channel: "WEB",
        externalId: "synthetic-auto-lead",
        contactName: "Тестовая заявка",
        text: "Нужна оценка чистки",
      });
      if (incoming.duplicate)
        throw new Error("Ожидалась новая тестовая заявка");
      expect(incoming.dealId).toBeTruthy();
      expect(
        await prisma.careJob.count({
          where: { dealId: incoming.dealId, event: "SCHEDULE_DEAL" },
        }),
      ).toBe(1);
      await runCareJobs(noon());
      expect(
        await prisma.task.count({
          where: {
            dealId: incoming.dealId,
            done: false,
            careKey: { startsWith: "stage:" },
          },
        }),
      ).toBe(2);
    });
    it("не дублирует отзыв, уже отправленный прежней автоматизацией", async () => {
      await sending();
      const a = await create();
      await prisma.notifyLog.create({
        data: {
          dealId: a.id,
          clientId: base.clientId,
          event: "AFTER_ISSUE",
          text: "Прежняя просьба об отзыве",
          status: "SENT",
          sentAt: new Date(),
        },
      });
      await request(
        `/deals/${a.id}/stage`,
        { stageId: base.stages.WON.id },
        "PATCH",
      );
      await runCareJobs(noon());
      expect(sendSpy).not.toHaveBeenCalled();
      expect(
        (
          await prisma.careJob.findUniqueOrThrow({
            where: { key: `${a.id}:REVIEW` },
          })
        ).status,
      ).toBe("CANCELLED");
    });
    async function bonusOrder(discount = 0) {
      const category = await prisma.category.create({
        data: { name: "Химчистка", slug: "himchistka" },
      });
      await prisma.product.update({
        where: { id: base.productA.id },
        data: { categoryId: category.id },
      });
      const response = await request("/deals", {
        clientId: base.clientId,
        sourceId,
        discount,
        items: [
          { productId: base.productA.id, quantity: 1, price: 1000 },
          { productId: base.productB.id, quantity: 1, price: 1000 },
        ],
      });
      expect(response.status).toBe(201);
      const deal = (await response.json()) as { id: string };
      const account = await prisma.loyaltyAccount.create({
        data: {
          clientId: base.clientId,
          balance: 1000,
          referralCode: "TIO-BONUS-TEST",
        },
      });
      await prisma.loyaltyTxn.create({
        data: {
          accountId: account.id,
          type: "ADJUST",
          amount: 1000,
          remaining: 1000,
          expiresAt: new Date(Date.now() + 60 * 86400000),
        },
      });
      return deal;
    }
    it("не разрешает покрыть ремонт бонусами и учитывает предыдущие списания", async () => {
      const d = await bonusOrder();
      expect(
        (await request("/loyalty/redeem", { dealId: d.id, amount: 501 }))
          .status,
      ).toBe(409);
      expect(
        (await request("/loyalty/redeem", { dealId: d.id, amount: 300 }))
          .status,
      ).toBe(200);
      const results = await Promise.all([
        request("/loyalty/redeem", { dealId: d.id, amount: 200 }),
        request("/loyalty/redeem", { dealId: d.id, amount: 200 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const paid = await prisma.payment.aggregate({
        where: { dealId: d.id, method: "BONUS" },
        _sum: { amount: true },
      });
      expect(Number(paid._sum.amount)).toBe(500);
      expect(
        (
          await prisma.loyaltyAccount.findUniqueOrThrow({
            where: { clientId: base.clientId },
          })
        ).balance,
      ).toBe(500);
    });
    it("для смешанного заказа со скидкой использует утверждённый способ распределения", async () => {
      const d = await bonusOrder(200);
      await prisma.setting.create({
        data: {
          key: SETTING_KEYS.loyalty,
          value: loyaltySettings.parse({
            cleaningDiscountRule: "PROPORTIONAL",
          }),
        },
      });
      expect(
        (await request("/loyalty/redeem", { dealId: d.id, amount: 451 }))
          .status,
      ).toBe(409);
      expect(
        (await request("/loyalty/redeem", { dealId: d.id, amount: 450 }))
          .status,
      ).toBe(200);
    });
    it("не придумывает базу химчистки, если распределение скидки не выбрано", async () => {
      const d = await bonusOrder(200);
      expect(
        (await request("/loyalty/redeem", { dealId: d.id, amount: 400 }))
          .status,
      ).toBe(409);
      expect(
        (
          await request("/loyalty/redeem", {
            dealId: d.id,
            amount: 400,
            cleaningBase: 800,
          })
        ).status,
      ).toBe(200);
      const payment = await prisma.payment.findFirstOrThrow({
        where: { dealId: d.id, method: "BONUS" },
      });
      expect(payment.note).toContain("база химчистки после скидки 800");
    });
  },
);
