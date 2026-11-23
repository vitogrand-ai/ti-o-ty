import { notifyStaff, lockDeal } from "../lib/revision9";
/**
 * Раздел «Цех» со «Светофором» (доработка 6, пп. 13-15).
 *
 * Зачем отдельный роут, а не часть /deals: мастерам по химчистке, покраске и
 * ремонту открыт только цех — ни клиентской базы, ни денег они видеть не
 * должны. Поэтому здесь свой guard (requireWorkshop) и намеренно узкий
 * `select`: наружу уходит только то, что нужно для работы с вещью.
 *
 * Светофор хранится в Deal.workshop как массив `{ label, status, note }` —
 * по одной записи на изделие заказа. Подпись изделия та же, что у фото
 * (`dealItemLabel` на фронте), поэтому фото «до»/«после» и кружок статуса
 * всегда говорят об одной и той же вещи.
 */
import {
  WORKSHOP_DEFAULT_STATUS,
  type WorkshopItemState,
  workshopPatchInput,
} from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { join } from "node:path";
import { requireAuth, requireWorkshop } from "../auth";
import { prisma } from "../db";
import { fileResponse } from "../lib/fileServe";
import { serialize } from "../lib/serialize";

export const workshop = new Hono();

workshop.use("*", requireAuth, requireWorkshop);

/** Подпись изделия позиции: «Кроссовки, Nike, Чёрный». */
function itemLabel(i: {
  itemName: string | null;
  itemBrand: string | null;
  itemColor: string | null;
}): string {
  return [i.itemName, i.itemBrand, i.itemColor]
    .map((s) => s?.trim() ?? "")
    .filter(Boolean)
    .join(", ");
}

/** Разбор сохранённого светофора: чужой формат молча игнорируем. */
function parseState(raw: unknown): WorkshopItemState[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkshopItemState[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.label !== "string") continue;
    out.push({
      label: r.label,
      status: (typeof r.status === "string"
        ? r.status
        : WORKSHOP_DEFAULT_STATUS) as WorkshopItemState["status"],
      note: typeof r.note === "string" ? r.note : "",
    });
  }
  return out;
}

/**
 * Светофор заказа: по одной строке на изделие состава. Сохранённые статусы
 * подмешиваем к актуальному списку изделий — состав заказа могли поправить
 * уже после того, как мастер расставил кружки.
 */
function stateFor(
  items: {
    itemName: string | null;
    itemBrand: string | null;
    itemColor: string | null;
  }[],
  saved: unknown,
  fallbackLabel: string,
): WorkshopItemState[] {
  const stored = new Map(parseState(saved).map((s) => [s.label, s]));

  const labels: string[] = [];
  for (const i of items) {
    const label = itemLabel(i);
    if (label && !labels.includes(label)) labels.push(label);
  }
  // Заказ без разложенного состава — одна строка по названию сделки
  if (labels.length === 0) labels.push(fallbackLabel);

  return labels.map((label) => ({
    label,
    status: stored.get(label)?.status ?? WORKSHOP_DEFAULT_STATUS,
    note: stored.get(label)?.note ?? "",
  }));
}

const dealSelect = {
  id: true,
  number: true,
  title: true,
  notes: true,
  readyAt: true,
  workshopState: true,
  masterName: true,
  ownWorkshop: true,
  workshop: { select: { name: true, isOwn: true } },
  createdAt: true,
  stage: { select: { id: true, name: true, color: true, isWorkshop: true } },
  items: {
    select: {
      id: true,
      itemName: true,
      itemBrand: true,
      itemColor: true,
      selfCleaned: true,
      repaired: true,
      painted: true,
      note: true,
      quantity: true,
      product: { select: { id: true, name: true } },
    },
  },
  attachments: {
    select: { id: true, name: true, mime: true, kind: true, itemLabel: true },
  },
} as const;

/**
 * Заказы в цехе. По умолчанию — те, что стоят на этапе с признаком
 * «в цехе»; ?all=1 показывает все незакрытые (нужно офису, не мастерам).
 */
workshop.get("/", async (c) => {
  const all = c.req.query("all") === "1";
  const rows = await prisma.deal.findMany({
    where: all ? { stage: { kind: "OPEN" } } : { stage: { isWorkshop: true } },
    orderBy: [{ readyAt: "asc" }, { createdAt: "asc" }],
    take: 200,
    select: dealSelect,
  });

  return c.json(
    serialize(
      rows.map((d) => ({
        ...d,
        partnerName: d.workshop?.name ?? null,
        workshop: stateFor(d.items, d.workshopState, d.title),
      })),
    ),
  );
});

/** Светофор одного заказа — карточка сделки в CRM берёт его отсюда же. */
workshop.get("/:id", async (c) => {
  const deal = await prisma.deal.findUnique({
    where: { id: c.req.param("id") },
    select: dealSelect,
  });
  if (!deal) return c.json({ error: "Заказ не найден" }, 404);
  return c.json(
    serialize({
      ...deal,
      partnerName: deal.workshop?.name ?? null,
      workshop: stateFor(deal.items, deal.workshopState, deal.title),
    }),
  );
});

/**
 * Сохранить светофор: цвета и комментарии мастера. Пишем состояние целиком —
 * строк на заказ единицы, а частичный патч по индексам ломался бы при правке
 * состава заказа.
 */
workshop.patch("/:id", zValidator("json", workshopPatchInput), async (c) => {
  const id = c.req.param("id");
  const { items } = c.req.valid("json");
  const updated = await prisma.$transaction(async (tx) => {
    await lockDeal(tx, id);
    const old = await tx.deal.findUnique({
      where: { id },
      select: { workshopState: true },
    });
    if (!old) return null;
    const previous = Array.isArray(old.workshopState)
      ? (old.workshopState as unknown as { label: string; note?: string }[])
      : [];
    const comments = items.filter(
      (x) =>
        x.note?.trim() &&
        x.note !== previous.find((p) => p.label === x.label)?.note,
    );
    const result = await tx.deal.update({
      where: { id },
      data: { workshopState: items },
      select: dealSelect,
    });
    if (comments.length)
      await notifyStaff(tx, {
        key: `comment:${id}:${crypto.randomUUID()}`,
        kind: "MASTER_COMMENT",
        title: `Комментарий мастера к заказу №${result.number}`,
        text:
          `Автор: ${c.get("user").name}\n` +
          comments.map((x) => `${x.label}: ${x.note}`).join("\n"),
        dealId: id,
        roles: ["ADMIN", "DIRECTOR", "MANAGER"],
      });
    return result;
  });
  if (!updated) return c.json({ error: "Заказ не найден" }, 404);
  return c.json(
    serialize({
      ...updated,
      partnerName: updated.workshop?.name ?? null,
      workshop: stateFor(updated.items, updated.workshopState, updated.title),
    }),
  );
});

/**
 * Фото изделия для цеха. Дубль эндпоинта из /deals намеренный: мастерам
 * открыт только этот роут, а без фото «до» работать в цехе нельзя.
 */
workshop.get("/attachments/:attId", async (c) => {
  const att = await prisma.dealAttachment.findUnique({
    where: { id: c.req.param("attId") },
  });
  if (!att) return c.json({ error: "Файл не найден" }, 404);
  const f = Bun.file(join(process.cwd(), "uploads", "deals", att.path));
  if (!(await f.exists()))
    return c.json({ error: "Файл отсутствует на диске" }, 404);
  return fileResponse(f, {
    mime: att.mime,
    name: att.name,
    forceDownload: c.req.query("download") === "1",
  });
});
