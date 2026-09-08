/**
 * Зарплата и мотивация мастеров (доработка 7, модуль 6): правила начисления,
 * журнал начислений, прогон расчёта за месяц и сводка по сотрудникам.
 *
 * Это деньги сотрудников — доступ такой же, как у «Финансов» (ADMIN/DIRECTOR),
 * удаление начисления — только ADMIN. Раздел скрыт, пока флаг `payroll`
 * выключен (`requireFeature`), как и остальные модули доработки 7.
 */
import { Role, payrollEntryInput, payrollRuleInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Prisma } from "@prisma/client";
import type { PayrollStatus } from "@prisma/client";
import { Hono } from "hono";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { requireFeature } from "../lib/features";
import { parsePaging } from "../lib/paging";
import {
  accrueForPeriod,
  cancelEntry,
  markPaid,
  payrollSummary,
} from "../lib/payroll";
import { serialize } from "../lib/serialize";

export const payroll = new Hono();

// Зарплата — деньги сотрудников: уровень доступа как у «Финансов».
payroll.use(
  "*",
  requireAuth,
  requireFeature("payroll"),
  requireRole("ADMIN", "DIRECTOR"),
);

const userInclude = { user: { select: { id: true, name: true, role: true } } };
const dealInclude = {
  deal: { select: { id: true, number: true, title: true } },
};

/**
 * Чужую ошибку lib/payroll.ts превращаем в HTTP-ответ так же, как в
 * routes/fiscal.ts: «не найдено» — 404, любой другой бизнес-конфликт
 * (уже выплачено/отменено, период не в том формате) — 409 с текстом как есть.
 */
function fail(err: unknown): { message: string; status: 404 | 409 } {
  const message =
    err instanceof Error ? err.message : "Не удалось выполнить операцию";
  return { message, status: message.includes("не найден") ? 404 : 409 };
}

const PERIOD_RE = /^\d{4}-\d{2}$/;

// ─────────────────────────── Правила начисления ───────────────────────────

payroll.get("/rules", async (c) => {
  const rules = await prisma.payrollRule.findMany({
    orderBy: [{ active: "desc" }, { createdAt: "desc" }],
    include: userInclude,
  });
  return c.json(serialize(rules));
});

payroll.post("/rules", zValidator("json", payrollRuleInput), async (c) => {
  const input = c.req.valid("json");
  // Схема допускает произвольную строку в role (общая для фронта и бэка) —
  // здесь единственное место, где значение реально уходит в БД с enum-полем,
  // поэтому подстраховываемся своей же схемой Role, а не дублируем список ролей.
  if (input.role && !Role.safeParse(input.role).success) {
    return c.json({ error: "Неизвестная роль" }, 400);
  }
  const created = await prisma.payrollRule.create({
    data: {
      userId: input.userId || null,
      role: input.userId ? null : (input.role as Role) || null,
      kind: input.kind,
      value: input.value,
      active: input.active,
      note: input.note || null,
    },
    include: userInclude,
  });
  return c.json(serialize(created), 201);
});

payroll.put("/rules/:id", zValidator("json", payrollRuleInput), async (c) => {
  const input = c.req.valid("json");
  if (input.role && !Role.safeParse(input.role).success) {
    return c.json({ error: "Неизвестная роль" }, 400);
  }
  const updated = await prisma.payrollRule.update({
    where: { id: c.req.param("id") },
    data: {
      userId: input.userId || null,
      role: input.userId ? null : (input.role as Role) || null,
      kind: input.kind,
      value: input.value,
      active: input.active,
      note: input.note || null,
    },
    include: userInclude,
  });
  return c.json(serialize(updated));
});

payroll.delete("/rules/:id", async (c) => {
  await prisma.payrollRule.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});

// ────────────────────────────── Начисления ────────────────────────────────

payroll.get("/entries", async (c) => {
  const period = c.req.query("period");
  const userId = c.req.query("userId");
  const status = c.req.query("status");
  if (status && !["ACCRUED", "PAID", "CANCELED"].includes(status)) {
    return c.json({ error: "Неизвестный статус начисления" }, 400);
  }

  const { take, skip } = parsePaging((k) => c.req.query(k), 500);
  const where: Prisma.PayrollEntryWhereInput = {
    ...(period ? { period } : {}),
    ...(userId ? { userId } : {}),
    ...(status ? { status: status as PayrollStatus } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.payrollEntry.findMany({
      where,
      orderBy: [{ period: "desc" }, { createdAt: "desc" }],
      take,
      skip,
      include: { ...userInclude, ...dealInclude },
    }),
    prisma.payrollEntry.count({ where }),
  ]);

  return c.json({ rows: serialize(rows), total });
});

// Ручное начисление или премия/удержание вне общего прогона расчёта.
payroll.post("/entries", zValidator("json", payrollEntryInput), async (c) => {
  const input = c.req.valid("json");
  const user = c.get("user");
  try {
    const created = await prisma.payrollEntry.create({
      data: {
        userId: input.userId,
        dealId: input.dealId || null,
        period: input.period,
        kind: input.kind,
        amount: input.amount,
        note: input.note || null,
        author: user.name,
      },
      include: { ...userInclude, ...dealInclude },
    });
    return c.json(serialize(created), 201);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return c.json(
        {
          error:
            "Начисление такого вида по этому заказу за этот период уже есть — отредактируйте существующее",
        },
        409,
      );
    }
    throw err;
  }
});

payroll.patch("/entries/:id/pay", async (c) => {
  const id = c.req.param("id");
  const user = c.get("user");
  try {
    await markPaid([id], user.name);
  } catch (err) {
    const { message, status } = fail(err);
    return c.json({ error: message }, status);
  }
  const entry = await prisma.payrollEntry.findUnique({
    where: { id },
    include: { ...userInclude, ...dealInclude },
  });
  return c.json(serialize(entry));
});

payroll.patch("/entries/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const user = c.get("user");
  try {
    await cancelEntry(id, user.name);
  } catch (err) {
    const { message, status } = fail(err);
    return c.json({ error: message }, status);
  }
  const entry = await prisma.payrollEntry.findUnique({
    where: { id },
    include: { ...userInclude, ...dealInclude },
  });
  return c.json(serialize(entry));
});

payroll.delete("/entries/:id", requireRole("ADMIN"), async (c) => {
  await prisma.payrollEntry.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});

// ───────────────────────── Прогон расчёта и сводка ─────────────────────────

const accruePeriodInput = z.object({
  period: z.string().regex(PERIOD_RE, "Период в формате ГГГГ-ММ"),
});

payroll.post("/accrue", zValidator("json", accruePeriodInput), async (c) => {
  const { period } = c.req.valid("json");
  const user = c.get("user");
  try {
    const result = await accrueForPeriod(period, user.name);
    return c.json(result);
  } catch (err) {
    // Здесь это не «не найдено»/бизнес-конфликт, а невалидный вход или
    // выключенный модуль — оба случая честнее отдать как 400.
    const message =
      err instanceof Error ? err.message : "Не удалось выполнить расчёт";
    return c.json({ error: message }, 400);
  }
});

payroll.get("/summary", async (c) => {
  const period = c.req.query("period");
  if (!period || !PERIOD_RE.test(period)) {
    return c.json({ error: "Укажите период в формате ГГГГ-ММ" }, 400);
  }
  const summary = await payrollSummary(period);
  return c.json(serialize(summary));
});
