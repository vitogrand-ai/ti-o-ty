/**
 * Жалобы и претензии клиентов (доработка 7, модуль 8). Учёт разбора спорных
 * ситуаций плюс метрика «Жалобы» на дашборде: доля от заказов, срок решения,
 * сумма компенсаций. Работает с ними тот же круг сотрудников, что ведёт
 * клиента (requireStaff) — раздел не про деньги компании, а про сервис.
 */
import {
  COMPLAINT_OPEN_STATUSES,
  COMPLAINT_REASONS,
  COMPLAINT_SEVERITIES,
  COMPLAINT_STATUSES,
  type ComplaintSeverity,
  type ComplaintStatus,
  complaintInput,
  complaintRate,
  complaintUpdateInput,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import type { Prisma } from "@prisma/client";
import { Hono } from "hono";
import { requireAuth, requireRole, requireStaff } from "../auth";
import { prisma } from "../db";
import { parsePeriodDate } from "../lib/dates";
import { requireFeature } from "../lib/features";
import { parsePaging } from "../lib/paging";
import { serialize } from "../lib/serialize";

export const complaints = new Hono();

complaints.use("*", requireAuth, requireFeature("complaints"), requireStaff);

const complaintInclude = {
  client: { select: { id: true, name: true, phone: true } },
  deal: { select: { id: true, number: true, title: true } },
  assignee: { select: { id: true, name: true } },
} as const;

// Список: фильтры по статусу/тяжести/клиенту/заказу/периоду и текстовый поиск.
complaints.get("/", async (c) => {
  const statusParam = c.req.query("status");
  const severityParam = c.req.query("severity");
  const clientId = c.req.query("clientId");
  const dealId = c.req.query("dealId");
  const q = c.req.query("q")?.trim();
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  const { take, skip } = parsePaging((k) => c.req.query(k), 500);

  const where: Prisma.ComplaintWhereInput = {
    ...(statusParam &&
    (COMPLAINT_STATUSES as readonly string[]).includes(statusParam)
      ? { status: statusParam as ComplaintStatus }
      : {}),
    ...(severityParam &&
    (COMPLAINT_SEVERITIES as readonly string[]).includes(severityParam)
      ? { severity: severityParam as ComplaintSeverity }
      : {}),
    clientId: clientId || undefined,
    dealId: dealId || undefined,
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { text: { contains: q, mode: "insensitive" } },
            { resolution: { contains: q, mode: "insensitive" } },
            { reason: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [data, total] = await Promise.all([
    prisma.complaint.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: complaintInclude,
      take,
      skip,
    }),
    prisma.complaint.count({ where }),
  ]);
  return c.json({ data: serialize(data), total });
});

/**
 * Метрика «Жалобы» для дашборда. Регистрируем маршрут раньше «/:id» —
 * иначе Hono примет «stats» за id жалобы.
 */
complaints.get("/stats", async (c) => {
  const from = parsePeriodDate(c.req.query("from"));
  const to = parsePeriodDate(c.req.query("to"));
  const createdAt =
    from || to
      ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) }
      : undefined;

  const [rows, dealsCount] = await Promise.all([
    prisma.complaint.findMany({
      where: createdAt ? { createdAt } : {},
      select: {
        status: true,
        severity: true,
        reason: true,
        compensation: true,
        createdAt: true,
        resolvedAt: true,
      },
    }),
    // Число заказов за тот же период — знаменатель доли жалоб (complaintRate).
    prisma.deal.count({ where: createdAt ? { createdAt } : {} }),
  ]);

  const total = rows.length;
  const open = rows.filter((r) =>
    COMPLAINT_OPEN_STATUSES.includes(r.status),
  ).length;
  const resolved = rows.filter((r) => r.status === "RESOLVED").length;
  const rejected = rows.filter((r) => r.status === "REJECTED").length;
  const compensationSum =
    Math.round(
      rows.reduce((acc, r) => acc + Number(r.compensation ?? 0), 0) * 100,
    ) / 100;

  // Срок решения — только по уже закрытым жалобам (resolvedAt проставлен).
  const resolutionHours = rows.flatMap((r) =>
    r.resolvedAt
      ? [(r.resolvedAt.getTime() - r.createdAt.getTime()) / 3_600_000]
      : [],
  );
  const avgResolutionHours =
    resolutionHours.length > 0
      ? Math.round(
          (resolutionHours.reduce((a, b) => a + b, 0) /
            resolutionHours.length) *
            10,
        ) / 10
      : null;

  const byReason: Record<string, number> = {};
  for (const reason of COMPLAINT_REASONS) byReason[reason] = 0;
  for (const r of rows) byReason[r.reason] = (byReason[r.reason] ?? 0) + 1;

  const bySeverity: Record<ComplaintSeverity, number> = {
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
  };
  for (const r of rows) bySeverity[r.severity] += 1;

  return c.json({
    total,
    open,
    resolved,
    rejected,
    rate: complaintRate(total, dealsCount),
    avgResolutionHours,
    compensationSum,
    byReason,
    bySeverity,
  });
});

complaints.get("/:id", async (c) => {
  const found = await prisma.complaint.findUnique({
    where: { id: c.req.param("id") },
    include: complaintInclude,
  });
  if (!found) return c.json({ error: "Жалоба не найдена" }, 404);
  return c.json(serialize(found));
});

complaints.post("/", zValidator("json", complaintInput), async (c) => {
  const i = c.req.valid("json");
  const user = c.get("user");

  // Заказ должен принадлежать тому же клиенту — иначе жалоба «прилипнет»
  // не к тому заказу и запутает и разбор, и метрику по клиенту.
  if (i.dealId) {
    const deal = await prisma.deal.findUnique({
      where: { id: i.dealId },
      select: { clientId: true },
    });
    if (!deal) return c.json({ error: "Заказ не найден" }, 404);
    if (deal.clientId !== i.clientId) {
      return c.json(
        { error: "Этот заказ оформлен на другого клиента — проверьте выбор" },
        409,
      );
    }
  }

  const created = await prisma.complaint.create({
    data: {
      clientId: i.clientId,
      dealId: i.dealId || null,
      reason: i.reason,
      text: i.text,
      severity: i.severity,
      assigneeId: i.assigneeId || null,
      author: user.name,
    },
    include: complaintInclude,
  });
  return c.json(serialize(created), 201);
});

complaints.patch(
  "/:id",
  zValidator("json", complaintUpdateInput),
  async (c) => {
    const id = c.req.param("id");
    const i = c.req.valid("json");

    const existing = await prisma.complaint.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!existing) return c.json({ error: "Жалоба не найдена" }, 404);

    const FINAL_STATUSES: ComplaintStatus[] = ["RESOLVED", "REJECTED"];
    // Жалобу в финальном статусе разрешаем вернуть в работу: разбор иногда
    // приходится пересмотреть (клиент донёс доказательства, компенсацию
    // пересчитали). Молчаливый запрет заставил бы заводить дубль жалобы и
    // рвал бы историю по клиенту — поэтому переход не блокируем, а просто
    // сбрасываем resolvedAt обратно.
    const resolvedAt =
      i.status === "RESOLVED" || i.status === "REJECTED"
        ? new Date()
        : FINAL_STATUSES.includes(existing.status)
          ? null
          : undefined;

    const updated = await prisma.complaint.update({
      where: { id },
      data: {
        status: i.status,
        resolution:
          i.resolution !== undefined ? i.resolution || null : undefined,
        compensation: i.compensation ?? undefined,
        severity: i.severity ?? undefined,
        assigneeId:
          i.assigneeId !== undefined ? i.assigneeId || null : undefined,
        resolvedAt,
      },
      include: complaintInclude,
    });
    return c.json(serialize(updated));
  },
);

complaints.delete("/:id", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  await prisma.complaint.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
