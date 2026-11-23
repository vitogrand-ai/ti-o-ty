import { CARE_KEY, careSettings, careSurveyInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import {
  requireAuth,
  requireManager,
  requireRole,
  requireStaff,
} from "../auth";
import { prisma } from "../db";
import { careTemplates, careVars, readCareSettings } from "../lib/customerCare";
import { esc, page } from "../lib/publicPage";
import { allowHit, clientIp } from "../lib/rateLimit";
import { serialize } from "../lib/serialize";
import { getLoyaltySettings } from "../lib/loyalty";

export const customerCare = new Hono();
customerCare.use("*", requireAuth, requireStaff);
customerCare.get("/settings", requireManager, async (c) =>
  c.json(await readCareSettings()),
);
customerCare.put(
  "/settings",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", careSettings),
  async (c) => {
    const cfg = c.req.valid("json");
    if (cfg.enabled && cfg.sendEnabled) {
      const loyalty = await getLoyaltySettings();
      if (
        loyalty.enabled &&
        (loyalty.ttlDays !== 180 ||
          loyalty.redeemCapPct !== 50 ||
          loyalty.reviewBonus !== 300)
      )
        return c.json(
          {
            error:
              "Перед отправкой проверьте программу лояльности: срок 180 дней, списание до 50%, награда за отзыв 300 бонусов. Сохранённые настройки не изменены автоматически.",
          },
          409,
        );
    }
    const ids = [
      cfg.assessmentStageId,
      cfg.waitingStageId,
      cfg.acceptedStageId,
      cfg.readyStageId,
    ].filter(Boolean);
    const stages = await prisma.stage.findMany({ where: { id: { in: ids } } });
    if (new Set(ids).size !== ids.length)
      return c.json(
        { error: "Приёмка, оценка и ожидание должны быть разными этапами" },
        409,
      );
    if (
      stages.length !== ids.length ||
      stages.some((s) => s.kind !== "OPEN" || s.isJunk)
    )
      return c.json(
        { error: "Выберите существующие открытые рабочие этапы" },
        409,
      );
    if (
      cfg.assessmentStageId &&
      cfg.waitingStageId &&
      stages.find((s) => s.id === cfg.assessmentStageId)?.pipelineId !==
        stages.find((s) => s.id === cfg.waitingStageId)?.pipelineId
    )
      return c.json(
        { error: "Оценка и ожидание должны находиться в одной воронке" },
        409,
      );
    if (
      cfg.administratorId &&
      !(await prisma.user.findFirst({
        where: {
          id: cfg.administratorId,
          active: true,
          role: { in: ["ADMIN", "DIRECTOR", "MANAGER"] },
        },
      }))
    )
      return c.json(
        { error: "Выберите действующего администратора или менеджера" },
        409,
      );
    await prisma.setting.upsert({
      where: { key: CARE_KEY },
      create: { key: CARE_KEY, value: cfg },
      update: { value: cfg },
    });
    return c.json(cfg);
  },
);
customerCare.get("/templates", async (c) => {
  const conversationId = c.req.query("conversationId");
  const convo = conversationId
    ? await prisma.conversation.findUnique({ where: { id: conversationId } })
    : null;
  const dealId = c.req.query("dealId");
  return c.json(
    await careTemplates(
      await careVars({ dealId, clientId: convo?.clientId, conversationId }),
    ),
  );
});
customerCare.get("/jobs", requireRole("ADMIN", "DIRECTOR"), async (c) =>
  c.json(
    serialize(
      await prisma.careJob.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ),
  ),
);
customerCare.get("/surveys", requireRole("ADMIN", "DIRECTOR"), async (c) =>
  c.json(
    serialize(
      await prisma.careSurvey.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          dealId: true,
          recommendation: true,
          result: true,
          factor: true,
          comment: true,
          answeredAt: true,
          createdAt: true,
        },
      }),
    ),
  ),
);
customerCare.get("/tasks", async (c) => {
  const conversationId = c.req.query("conversationId");
  const dealId = c.req.query("dealId");
  const convo = conversationId
    ? await prisma.conversation.findUnique({ where: { id: conversationId } })
    : null;
  return c.json(
    serialize(
      await prisma.task.findMany({
        where: {
          done: false,
          ...(dealId
            ? { dealId }
            : conversationId
              ? {
                  OR: [
                    { conversationId },
                    ...(convo?.clientId ? [{ clientId: convo.clientId }] : []),
                  ],
                }
              : { careKey: { not: null } }),
        },
        orderBy: { dueDate: "asc" },
        take: 50,
      }),
    ),
  );
});
customerCare.post(
  "/jobs/:id/retry",
  requireRole("ADMIN", "DIRECTOR"),
  zValidator("json", z.object({ checkedDelivery: z.literal(true) })),
  async (c) => {
    const updated = await prisma.careJob.updateMany({
      where: {
        id: c.req.param("id"),
        status: { in: ["FAILED", "PROCESSING"] },
      },
      data: { status: "PENDING", error: null, startedAt: null },
    });
    return c.json({ updated: updated.count });
  },
);

customerCare.get("/preferences/:id", async (c) => {
  const convo = await prisma.conversation.findUnique({
    where: { id: c.req.param("id") },
    include: { client: { select: { careOptOut: true } } },
  });
  if (!convo) return c.json({ error: "Диалог не найден" }, 404);
  return c.json({ optOut: convo.careOptOut || !!convo.client?.careOptOut });
});
customerCare.put(
  "/preferences/:id",
  zValidator("json", z.object({ optOut: z.boolean() })),
  async (c) => {
    const convo = await prisma.conversation.findUnique({
      where: { id: c.req.param("id") },
    });
    if (!convo) return c.json({ error: "Диалог не найден" }, 404);
    const { optOut } = c.req.valid("json");
    await prisma.$transaction(async (tx) => {
      await tx.conversation.update({
        where: { id: convo.id },
        data: { careOptOut: optOut },
      });
      if (convo.clientId) {
        await tx.client.update({
          where: { id: convo.clientId },
          data: { careOptOut: optOut },
        });
        await tx.conversation.updateMany({
          where: { clientId: convo.clientId },
          data: { careOptOut: optOut },
        });
      }
    });
    return c.json({ optOut });
  },
);

/** Форма по отдельному одноразовому токену, без сведений о клиенте. */
export const careSurveyPublic = new Hono();
const FACTORS = {
  QUALITY: "Качество чистки",
  STAFF: "Отношение сотрудников",
  SPEED: "Скорость выполнения",
  PRICE: "Цена и соотношение с результатом",
  CONVENIENCE: "Удобство обслуживания",
};
careSurveyPublic.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  const ip = clientIp((h) => c.req.header(h));
  if (!allowHit(`care-survey:${ip}`, 60, 10 * 60_000))
    return c.text("Попробуйте позже", 429);
  await next();
});
careSurveyPublic.get("/:token", async (c) => {
  const s = await prisma.careSurvey.findUnique({
    where: { token: c.req.param("token") },
  });
  if (!s || s.expiresAt < new Date())
    return c.html(
      page("<h1>Ссылка недействительна</h1>", "Оценка качества"),
      404,
    );
  if (s.answeredAt)
    return c.html(
      page(
        "<h1>Спасибо за вашу оценку!</h1><p>Ваш ответ уже сохранён.</p>",
        "Оценка качества",
      ),
    );
  const radios = (name: string, max: number, min = 0) =>
    Array.from(
      { length: max - min + 1 },
      (_, i) =>
        `<label class="care-score"><input required type="radio" name="${name}" value="${i + min}"><span>${i + min}</span></label>`,
    ).join("");
  const fields = `<h1>Ти-О-Ту — оценка качества обслуживания</h1><p>Спасибо, что доверили нам свои вещи! Нам важно ваше мнение.</p><form class="care-form" method="post"><fieldset><legend>1. Насколько вероятно, что вы порекомендуете нас друзьям?</legend><div class="care-scale">${radios("recommendation", 10)}</div><p>0 — точно не порекомендую · 10 — обязательно порекомендую</p></fieldset><fieldset><legend>2. Насколько вы довольны результатом чистки?</legend><div class="care-scale care-scale-five">${radios("result", 5, 1)}</div></fieldset><fieldset><legend>3. Что больше всего повлияло на вашу оценку?</legend>${Object.entries(
    FACTORS,
  )
    .map(
      ([code, title]) =>
        `<label class="care-factor"><input required type="radio" name="factor" value="${code}"> ${esc(title)}</label>`,
    )
    .join(
      "",
    )}</fieldset><p><label>4. Что нам стоит улучшить?<br><textarea name="comment" maxlength="2000" rows="4" style="width:100%" placeholder="Ваш комментарий (необязательно)"></textarea></label></p><button type="submit">Отправить оценку</button></form>`;
  const styles = `<style>
.care-form fieldset{border:0;margin:24px 0;padding:0;min-width:0}
.care-form legend{font-weight:600;margin-bottom:12px;padding:0}
.care-scale{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.care-scale-five{grid-template-columns:repeat(5,minmax(0,1fr))}
.care-score{position:relative;display:grid;place-items:center;min-height:44px;border:1px solid #dfe2ef;border-radius:10px;cursor:pointer}
.care-score input{position:absolute;opacity:0;width:1px;height:1px}
.care-score:has(input:checked){background:#000cbf;color:white;border-color:#000cbf}
.care-score:focus-within{outline:2px solid #fdba2f;outline-offset:2px}
.care-factor{display:flex;align-items:center;gap:10px;min-height:44px;margin:6px 0;padding:8px 12px;border:1px solid #e5e7ef;border-radius:10px;cursor:pointer}
.care-factor:has(input:checked){background:#f0f1ff;border-color:#000cbf}
.care-form textarea{font:inherit;border:1px solid #dfe2ef;border-radius:12px;padding:12px;resize:vertical}
.care-content h1{margin-top:0}.care-form p{font-size:13px;color:#6a6f8c}
</style>`;
  return c.html(
    page(
      `${styles}<div class="body care-content">${fields}</div>`,
      "Оценка качества",
    ),
  );
});
careSurveyPublic.post("/:token", async (c) => {
  const token = c.req.param("token");
  const body = await c.req.parseBody();
  // Пустая строка не превращается в оценку 0 при приведении к числу.
  if (!body.recommendation || !body.result)
    return c.text("Выберите обе оценки", 400);
  const parsed = careSurveyInput.safeParse(body);
  if (!parsed.success) return c.text("Проверьте заполнение анкеты", 400);
  const s = await prisma.careSurvey.findUnique({ where: { token } });
  if (!s || s.expiresAt < new Date())
    return c.text("Ссылка недействительна", 404);
  const d = await prisma.deal.findUnique({ where: { id: s.dealId } });
  if (!d) return c.text("Заказ не найден", 404);
  const { recommendation, result, factor, comment } = parsed.data;
  await prisma.$transaction(async (tx) => {
    const saved = await tx.careSurvey.updateMany({
      where: { id: s.id, answeredAt: null },
      data: { recommendation, result, factor, comment, answeredAt: new Date() },
    });
    if (!saved.count) return;
    await tx.client.update({
      where: { id: d.clientId },
      data: { npsScore: recommendation, npsAt: new Date() },
    });
    await tx.interaction.create({
      data: {
        clientId: d.clientId,
        dealId: d.id,
        type: "NOTE",
        author: "Анкета клиента",
        text: `Оценка заказа №${d.number}: рекомендация ${recommendation}/10; результат ${result}/5; причина: ${FACTORS[factor]}. ${comment}`,
      },
    });
    if (recommendation <= 6 || result <= 3)
      await tx.task.upsert({
        where: { careKey: `survey:${s.id}` },
        create: {
          careKey: `survey:${s.id}`,
          clientId: d.clientId,
          dealId: d.id,
          assigneeId: d.ownerId,
          dueDate: new Date(),
          title: `Связаться по низкой оценке заказа №${d.number}; выяснить проблему и согласовать решение`,
        },
        update: {},
      });
  });
  return c.html(
    page(
      "<h1>Спасибо за вашу оценку!</h1><p>Ваш ответ поможет нам улучшить сервис.</p>",
      "Оценка качества",
    ),
  );
});
