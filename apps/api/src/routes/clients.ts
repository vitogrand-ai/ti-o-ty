import { randomUUID } from "node:crypto";
import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { clientInput, formatPhone, normalizePhone } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireManager, requireStaff } from "../auth";
import { prisma } from "../db";
import { fileResponse } from "../lib/fileServe";
import { serialize } from "../lib/serialize";

export const clients = new Hono();

// Клиенты (ПДн, ИНН, документы, обороты) — только авторизованным сотрудникам.
// Это же закрывает прямой доступ к вложениям клиентов по id (IDOR).
clients.use("*", requireAuth, requireStaff);

// Каталог хранения документов клиентов
const UPLOAD_DIR = join(process.cwd(), "uploads", "clients");
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 МБ

// Сортировки списка (совпадают с колонками страницы «Клиенты»)
type ClientSort = "name" | "deals" | "spent" | "avg" | "recent";
const CLIENT_SORTS: ClientSort[] = ["name", "deals", "spent", "avg", "recent"];

clients.get("/", async (c) => {
  const search = c.req.query("search")?.trim();
  const sourceId = c.req.query("sourceId")?.trim();
  const sortQ = c.req.query("sort");
  const sort: ClientSort = CLIENT_SORTS.includes(sortQ as ClientSort)
    ? (sortQ as ClientSort)
    : "spent";
  // limit>0 — вернуть только страницу; без limit — весь набор (нужен пикеру выбора клиента)
  const limit = Math.max(0, Number(c.req.query("limit")) || 0);
  const offset = Math.max(0, Number(c.req.query("offset")) || 0);

  const rows = await prisma.client.findMany({
    where: {
      ...(sourceId ? { sourceId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              { company: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    // Только сам клиент + число сделок; суммы агрегируем в БД (без выгрузки всех сделок).
    // Лояльность и партнёр-источник нужны колонкам списка клиентов.
    include: {
      source: true,
      loyalty: { select: { balance: true, level: true } },
      referrer: { select: { id: true, name: true, kind: true } },
      _count: { select: { deals: true } },
    },
  });

  const ids = rows.map((r) => r.id);

  // Агрегаты считаются на стороне БД (Decimal _sum), без накопления в JS-float
  // и без выгрузки каждой сделки в память. «Оборот» — по выигранным сделкам.
  const [wonAgg, lastAgg] = await Promise.all([
    prisma.deal.groupBy({
      by: ["clientId"],
      where: { clientId: { in: ids }, stage: { kind: "WON" } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.deal.groupBy({
      by: ["clientId"],
      where: { clientId: { in: ids } },
      _max: { createdAt: true },
    }),
  ]);

  const wonById = new Map(wonAgg.map((w) => [w.clientId, w]));
  const lastById = new Map(lastAgg.map((l) => [l.clientId, l._max.createdAt]));

  const enriched = rows.map((cl) => {
    const won = wonById.get(cl.id);
    const wonCount = won?._count._all ?? 0;
    // Сумму конвертируем из Decimal один раз — без поэлементного float-сложения
    const totalSpent = won?._sum.amount?.toNumber() ?? 0;
    const { _count, ...rest } = cl;
    return {
      ...rest,
      dealsCount: _count.deals,
      wonCount,
      totalSpent,
      avgCheck: wonCount ? Math.round(totalSpent / wonCount) : 0,
      lastDealAt: lastById.get(cl.id) ?? null,
    };
  });

  // Сортировка на сервере — по ВСЕМУ отфильтрованному набору, а не по странице,
  // чтобы список не «врал» при пагинации на объёме.
  const ts = (d: Date | null) => (d ? d.getTime() : 0);
  enriched.sort((a, b) => {
    switch (sort) {
      case "deals":
        return b.dealsCount - a.dealsCount;
      case "spent":
        return b.totalSpent - a.totalSpent;
      case "avg":
        return b.avgCheck - a.avgCheck;
      case "recent":
        return ts(b.lastDealAt) - ts(a.lastDealAt);
      default:
        return a.name.localeCompare(b.name, "ru");
    }
  });

  const total = enriched.length;
  // Сумма оборота — по всему набору (для футера), не только по странице
  const totalSum = enriched.reduce((s, cl) => s + cl.totalSpent, 0);
  const data = limit > 0 ? enriched.slice(offset, offset + limit) : enriched;

  return c.json({ data: serialize(data), total, totalSum });
});

// ─────────────────── Документы клиента ───────────────────

// Загрузка файла к клиенту (multipart: file, kind?)
clients.post("/:id/attachments", async (c) => {
  const clientId = c.req.param("id");
  const exists = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true },
  });
  if (!exists) return c.json({ error: "Клиент не найден" }, 404);

  const body = await c.req.parseBody();
  const file = body["file"];
  const kind = typeof body["kind"] === "string" ? body["kind"] : null;
  if (!(file instanceof File)) return c.json({ error: "Файл не передан" }, 400);
  if (file.size > MAX_FILE_SIZE)
    return c.json({ error: "Файл больше 25 МБ" }, 400);

  const dir = join(UPLOAD_DIR, clientId);
  await mkdir(dir, { recursive: true });
  const safeName =
    file.name.replace(/[^\p{L}\p{N}.\-_ ]/gu, "_").slice(0, 150) || "file";
  const stored = `${randomUUID()}-${safeName}`;
  await Bun.write(join(dir, stored), file);

  const att = await prisma.clientAttachment.create({
    data: {
      clientId,
      name: file.name.slice(0, 200),
      path: join(clientId, stored),
      mime: file.type || "application/octet-stream",
      size: file.size,
      kind: kind || null,
    },
  });
  return c.json(serialize(att), 201);
});

// Скачивание/просмотр файла клиента
clients.get("/attachments/:attId", async (c) => {
  const att = await prisma.clientAttachment.findUnique({
    where: { id: c.req.param("attId") },
  });
  if (!att) return c.json({ error: "Файл не найден" }, 404);
  const f = Bun.file(join(UPLOAD_DIR, att.path));
  if (!(await f.exists()))
    return c.json({ error: "Файл отсутствует на диске" }, 404);
  return fileResponse(f, {
    mime: att.mime,
    name: att.name,
    forceDownload: c.req.query("download") === "1",
  });
});

// Удаление файла клиента
clients.delete("/attachments/:attId", async (c) => {
  const att = await prisma.clientAttachment.findUnique({
    where: { id: c.req.param("attId") },
  });
  if (!att) return c.body(null, 204);
  await prisma.clientAttachment.delete({ where: { id: att.id } });
  await unlink(join(UPLOAD_DIR, att.path)).catch(() => {});
  return c.body(null, 204);
});

clients.get("/:id", async (c) => {
  const client = await prisma.client.findUnique({
    where: { id: c.req.param("id") },
    include: {
      source: true,
      deals: {
        orderBy: { createdAt: "desc" },
        include: {
          stage: { select: { id: true, name: true, kind: true, color: true } },
          items: { include: { product: { select: { name: true } } } },
        },
      },
      attachments: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!client) return c.json({ error: "Клиент не найден" }, 404);
  return c.json(serialize(client));
});

function normalize(input: Record<string, unknown>) {
  const raw = (input.phone as string) || null;
  // Телефон храним в едином виде «+7 (999) 123-45-67», чтобы список клиентов
  // выглядел однородно независимо от того, как номер ввели.
  const phone = raw ? formatPhone(raw) || raw : null;
  const npsScore = input.npsScore as number | undefined;
  return {
    name: input.name as string,
    phone,
    // Канонический вид — только для поиска дублей; показываем отформатированный phone.
    phoneNorm: normalizePhone(raw),
    email: (input.email as string) || null,
    company: (input.company as string) || null,
    inn: (input.inn as string) || null,
    notes: (input.notes as string) || null,
    sourceId: (input.sourceId as string) || null,
    birthDate: (input.birthDate as Date | undefined) ?? null,
    npsScore: npsScore ?? null,
    // Дату оценки ставим только когда оценка действительно пришла
    ...(npsScore === undefined ? {} : { npsAt: new Date() }),
    referrerId: (input.referrerId as string) || null,
  };
}

/**
 * Клиент с таким же телефоном (по каноническому виду), исключая самого себя.
 * Ловит записи в разных форматах: «+7 (999)…» и «8 999…» — один и тот же номер.
 */
async function findPhoneTwin(phoneNorm: string | null, exceptId?: string) {
  if (!phoneNorm) return null;
  return prisma.client.findFirst({
    where: { phoneNorm, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, name: true, phone: true, company: true },
  });
}

clients.post("/", zValidator("json", clientInput), async (c) => {
  const data = normalize(c.req.valid("json"));
  const twin = await findPhoneTwin(data.phoneNorm);
  if (twin) {
    return c.json(
      {
        error: `Клиент с таким телефоном уже есть: ${twin.name}${twin.company ? ` (${twin.company})` : ""}`,
        existing: twin,
      },
      409,
    );
  }
  const created = await prisma.client.create({
    data,
    include: {
      source: true,
      loyalty: { select: { balance: true, level: true } },
      referrer: { select: { id: true, name: true, kind: true } },
      _count: { select: { deals: true } },
    },
  });
  return c.json(serialize(created), 201);
});

clients.put("/:id", zValidator("json", clientInput), async (c) => {
  const id = c.req.param("id");
  const data = normalize(c.req.valid("json"));
  const twin = await findPhoneTwin(data.phoneNorm, id);
  if (twin) {
    return c.json(
      {
        error: `Клиент с таким телефоном уже есть: ${twin.name}${twin.company ? ` (${twin.company})` : ""}`,
        existing: twin,
      },
      409,
    );
  }
  const updated = await prisma.client.update({
    where: { id },
    data,
    include: {
      source: true,
      loyalty: { select: { balance: true, level: true } },
      referrer: { select: { id: true, name: true, kind: true } },
      _count: { select: { deals: true } },
    },
  });
  return c.json(serialize(updated));
});

clients.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const deals = await prisma.deal.count({ where: { clientId: id } });
  if (deals > 0) {
    return c.json({ error: "У клиента есть сделки — удаление запрещено" }, 409);
  }
  await prisma.client.delete({ where: { id } });
  return c.body(null, 204);
});

/**
 * Объединение карточек-дублей: всё содержимое дубля (сделки, задачи, лента,
 * диалоги, файлы) переезжает в основную карточку, пустые поля основной
 * дозаполняются из дубля, дубль удаляется. Паттерн — из VIVA RENT CRM.
 */
clients.post("/:id/merge", requireManager, async (c) => {
  const id = c.req.param("id");
  const body = await c.req
    .json<{ duplicateId?: string }>()
    .catch(() => ({}) as { duplicateId?: string });
  const duplicateId = body.duplicateId;
  if (!duplicateId || duplicateId === id) {
    return c.json({ error: "Укажите карточку-дубль для объединения" }, 400);
  }
  const [main, dup] = await Promise.all([
    prisma.client.findUnique({ where: { id } }),
    prisma.client.findUnique({ where: { id: duplicateId } }),
  ]);
  if (!main || !dup) return c.json({ error: "Клиент не найден" }, 404);

  // Заметки склеиваем; телефон дубля не теряем, если отличается от основного
  const noteParts = [main.notes, dup.notes].filter(Boolean) as string[];
  if (dup.phone && dup.phoneNorm !== main.phoneNorm) {
    noteParts.push(
      `Телефон из объединённой карточки «${dup.name}»: ${dup.phone}`,
    );
  }

  await prisma.$transaction([
    prisma.deal.updateMany({
      where: { clientId: dup.id },
      data: { clientId: id },
    }),
    prisma.task.updateMany({
      where: { clientId: dup.id },
      data: { clientId: id },
    }),
    prisma.interaction.updateMany({
      where: { clientId: dup.id },
      data: { clientId: id },
    }),
    prisma.conversation.updateMany({
      where: { clientId: dup.id },
      data: { clientId: id },
    }),
    prisma.clientAttachment.updateMany({
      where: { clientId: dup.id },
      data: { clientId: id },
    }),
    prisma.client.update({
      where: { id },
      data: {
        email: main.email ?? dup.email,
        company: main.company ?? dup.company,
        inn: main.inn ?? dup.inn,
        sourceId: main.sourceId ?? dup.sourceId,
        notes: noteParts.length ? noteParts.join("\n") : null,
      },
    }),
    prisma.client.delete({ where: { id: dup.id } }),
  ]);

  const merged = await prisma.client.findUnique({
    where: { id },
    include: { source: true, _count: { select: { deals: true } } },
  });
  return c.json(serialize(merged));
});
