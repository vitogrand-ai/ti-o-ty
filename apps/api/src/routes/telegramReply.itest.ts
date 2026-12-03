import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { CONNECTORS } from "../connectors";
import { prisma } from "../db";
import { authHeader, resetDb } from "../test/db";
import { inbox } from "./inbox";

describe.skipIf(!process.env.RUN_DB_TESTS)(
  "Срок ответа Telegram Business",
  () => {
    const app = new Hono().route("/inbox", inbox);
    const original = { ...CONNECTORS.TELEGRAM };
    let headers: Record<string, string>;
    let sent = 0;

    beforeEach(async () => {
      await resetDb(prisma);
      headers = await authHeader();
      sent = 0;
      CONNECTORS.TELEGRAM.isConfigured = () => true;
      CONNECTORS.TELEGRAM.send = async () => {
        sent++;
        return { externalId: "synthetic-reply" };
      };
    });
    afterEach(() => Object.assign(CONNECTORS.TELEGRAM, original));

    async function seed(business = true) {
      return prisma.conversation.create({
        data: {
          channel: "TELEGRAM",
          externalId: "synthetic-chat",
          tgBusinessConnId: business ? "synthetic-connection" : null,
          messages: {
            create: [
              {
                direction: "IN",
                text: "hello",
                createdAt: new Date(Date.now() - 69 * 3600000),
              },
              {
                direction: "OUT",
                text: "recent outgoing",
                createdAt: new Date(),
              },
            ],
          },
        },
      });
    }
    const send = (id: string) =>
      app.request(`/inbox/conversations/${id}/send`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "synthetic answer" }),
      });

    test("новый исходящий не открывает срок; отказ не создаёт сообщение", async () => {
      const convo = await seed();
      const detail = await app.request(`/inbox/conversations/${convo.id}`, {
        headers,
      });
      expect(
        ((await detail.json()) as { sendAvailability: { allowed: boolean } })
          .sendAvailability.allowed,
      ).toBe(false);
      const result = await send(convo.id);
      expect(result.status).toBe(409);
      expect(((await result.json()) as { error: string }).error).toContain(
        "24 часов",
      );
      expect(sent).toBe(0);
      expect(
        await prisma.message.count({ where: { conversationId: convo.id } }),
      ).toBe(2);
    });

    test("новое входящее открывает ответ автоматически", async () => {
      const convo = await seed();
      await prisma.message.create({
        data: {
          conversationId: convo.id,
          direction: "IN",
          text: "new incoming",
        },
      });
      const detail = await app.request(`/inbox/conversations/${convo.id}`, {
        headers,
      });
      expect(
        ((await detail.json()) as { sendAvailability: { allowed: boolean } })
          .sendAvailability.allowed,
      ).toBe(true);
      const result = await send(convo.id);
      expect(result.status).toBe(200);
      expect(((await result.json()) as { delivered: boolean }).delivered).toBe(
        true,
      );
      expect(sent).toBe(1);
    });

    test("обычный чат бота не получает ограничение бизнес-чата", async () => {
      const convo = await seed(false);
      const result = await send(convo.id);
      expect(result.status).toBe(200);
      expect(sent).toBe(1);
    });
  },
);
