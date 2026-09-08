/**
 * Склад расходников (доработка 7, модуль 5): движения по остаткам, автосписание
 * по нормам при выдаче заказа и сводка за период. Формулы остатка и порога
 * закупки — в `@crmbase/shared` (`applyStockMove`, `isLowStock`), здесь —
 * только то, что требует базы, плюс `plannedWriteOff` — её вынесли отдельно,
 * потому что расчёт «что и сколько списать» стоит проверять без БД.
 */
import type { Material, Prisma, StockMoveType } from "@prisma/client";
import {
  applyStockMove,
  isLowStock,
  round2,
  type StockMoveInput,
} from "@crmbase/shared";
import { prisma } from "../db";
import { isFeatureOn } from "./features";

/** Округление до третьего знака — как в `applyStockMove`: миллилитры, граммы. */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Общий include для движения: имя/ед. расходника и номер сделки для журнала. */
export const moveInclude = {
  material: { select: { id: true, name: true, unit: true } },
  deal: { select: { id: true, number: true, title: true } },
} satisfies Prisma.StockMoveInclude;

export type StockMoveWithRelations = Prisma.StockMoveGetPayload<{
  include: typeof moveInclude;
}>;

/**
 * Записывает движение и пересчитывает остаток расходника одной транзакцией —
 * иначе при параллельных движениях по одному материалу остаток может
 * разъехаться с журналом (прочитали остаток, кто-то успел его изменить,
 * записали уже неактуальную сумму).
 *
 * Смысл поля `quantity` в движении различается по типу, и это осознанный
 * выбор, а не недосмотр: для IN/OUT это сколько единиц пришло/ушло (как и
 * задаёт схема — «количество всегда положительное»), а для ADJUST — это тот
 * же факт, что принимает `applyStockMove` (итоговый остаток по факту
 * инвентаризации), а не дельта между старым и новым значением. Дельта плюс
 * знак потребовали бы отдельного поля «направление» только ради ADJUST, а
 * факт остатка и так самодостаточен — из него видно, к чему привели склад,
 * и это ровно то число, которое ввёл кладовщик.
 */
export async function registerMove(
  input: StockMoveInput,
  author?: string,
): Promise<StockMoveWithRelations> {
  return prisma.$transaction(async (tx) => {
    // findUniqueOrThrow: отсутствие расходника — P2025, его превращает в 404
    // общий обработчик в app.ts, отдельная проверка в роуте не нужна.
    const material = await tx.material.findUniqueOrThrow({
      where: { id: input.materialId },
    });
    const next = applyStockMove(
      material.quantity.toNumber(),
      input.type,
      input.quantity,
    );

    const move = await tx.stockMove.create({
      data: {
        materialId: input.materialId,
        type: input.type,
        quantity: input.quantity,
        price: input.price ?? null,
        dealId: input.dealId || null,
        note: input.note || null,
        author: author ?? null,
      },
      include: moveInclude,
    });

    await tx.material.update({
      where: { id: input.materialId },
      data: { quantity: next },
    });

    return move;
  });
}

export interface DealItemLike {
  productId: string;
  /** Количество в позиции заказа (дробное — часы, м², пары и т.п.) */
  quantity: number;
}

export interface MaterialNormLike {
  productId: string;
  materialId: string;
  /** Норма расхода на единицу услуги */
  quantity: number;
}

export interface PlannedWriteOffLine {
  materialId: string;
  quantity: number;
}

/**
 * Что нужно списать по заказу: для каждой позиции берём нормы её услуги,
 * умножаем на количество в позиции и складываем по материалу — в одном
 * заказе может быть несколько позиций, расходующих один и тот же материал
 * (например, два разных изделия чистятся одной химией), и списывать их
 * нужно одним движением, а не дублировать записи в журнале.
 *
 * Чистая функция без обращения к Prisma — расчёт нормы не должен требовать
 * БД, чтобы его можно было проверить юнит-тестом.
 */
export function plannedWriteOff(
  items: DealItemLike[],
  norms: MaterialNormLike[],
): PlannedWriteOffLine[] {
  const byMaterial = new Map<string, number>();

  for (const item of items) {
    for (const norm of norms) {
      if (norm.productId !== item.productId) continue;
      const need = round3(norm.quantity * item.quantity);
      byMaterial.set(
        norm.materialId,
        round3((byMaterial.get(norm.materialId) ?? 0) + need),
      );
    }
  }

  return [...byMaterial.entries()].map(([materialId, quantity]) => ({
    materialId,
    quantity,
  }));
}

/**
 * Автосписание расходников по нормам при выдаче заказа.
 *
 * Идемпотентно: если по этому заказу уже есть хоть одно списание (движение
 * OUT с этим `dealId`), повторно не списываем и возвращаем пустой массив —
 * без этой проверки повторный переход в этап выдачи (или повторный вызов
 * хука из-за ретрая) списал бы материалы дважды.
 *
 * Работает только при включённом модуле: выключенный модуль не должен менять
 * остатки, даже если хук выдачи заказа уже подключён к вызову этой функции.
 */
export async function writeOffForDeal(
  dealId: string,
  author?: string,
): Promise<{ material: string; quantity: number }[]> {
  if (!(await isFeatureOn("materials"))) return [];

  const already = await prisma.stockMove.findFirst({
    where: { dealId, type: "OUT" },
    select: { id: true },
  });
  if (already) return [];

  const items = await prisma.dealItem.findMany({
    where: { dealId },
    select: { productId: true, quantity: true },
  });
  if (items.length === 0) return [];

  const productIds = [...new Set(items.map((i) => i.productId))];
  const norms = await prisma.materialNorm.findMany({
    where: { productId: { in: productIds } },
    include: { material: { select: { id: true, name: true } } },
  });
  if (norms.length === 0) return [];

  const planned = plannedWriteOff(
    items.map((i) => ({
      productId: i.productId,
      quantity: i.quantity.toNumber(),
    })),
    norms.map((n) => ({
      productId: n.productId,
      materialId: n.materialId,
      quantity: n.quantity.toNumber(),
    })),
  );
  if (planned.length === 0) return [];

  const materialNames = new Map(
    norms.map((n) => [n.materialId, n.material.name]),
  );

  return prisma.$transaction(async (tx) => {
    const result: { material: string; quantity: number }[] = [];

    for (const line of planned) {
      const material = await tx.material.findUnique({
        where: { id: line.materialId },
      });
      // Норма ссылается на расходник, которого больше нет (удалили карточку) —
      // не блокируем выдачу заказа из-за списания, просто пропускаем строку.
      if (!material) continue;

      const next = applyStockMove(
        material.quantity.toNumber(),
        "OUT",
        line.quantity,
      );
      await tx.stockMove.create({
        data: {
          materialId: line.materialId,
          type: "OUT",
          quantity: line.quantity,
          dealId,
          note: "Автосписание по норме при выдаче заказа",
          author: author ?? null,
        },
      });
      await tx.material.update({
        where: { id: line.materialId },
        data: { quantity: next },
      });

      result.push({
        material: materialNames.get(line.materialId) ?? material.name,
        quantity: line.quantity,
      });
    }

    return result;
  });
}

/** Активные расходники, у которых остаток опустился до порога закупки. */
export async function lowStock(): Promise<Material[]> {
  const materials = await prisma.material.findMany({ where: { active: true } });
  return materials.filter((m) =>
    isLowStock(m.quantity.toNumber(), m.minQuantity.toNumber()),
  );
}

export interface StockSummary {
  /** Закуплено за период (сумма приходов: количество × цена) */
  purchased: number;
  /** Списано за период, в единицах измерения (по всем материалам сразу) */
  writtenOffQty: number;
  /** Стоимость списанного — количество списания по текущей цене расходника */
  writtenOffCost: number;
  /** Топ-10 материалов по количеству списания за период */
  top: { materialId: string; name: string; quantity: number }[];
}

/**
 * Сводка склада за период. `from`/`to` — границы по дате движения
 * (`YYYY-MM-DD` или полный ISO), обе не обязательны.
 *
 * Стоимость списанного считаем по ТЕКУЩЕЙ цене расходника, а не по цене на
 * момент списания: у движения OUT цены нет (её указывают только для
 * поступлений, `price` в схеме — «цена за единицу для поступлений»), а
 * заводить отдельную историю цен ради сводки — overkill для склада химчистки.
 */
export async function stockSummary(
  from?: string,
  to?: string,
): Promise<StockSummary> {
  const range =
    from || to
      ? {
          createdAt: {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(to) } : {}),
          },
        }
      : {};

  const moves = await prisma.stockMove.findMany({
    where: { ...range, type: { in: ["IN", "OUT"] as StockMoveType[] } },
    include: { material: { select: { name: true, price: true } } },
  });

  let purchased = 0;
  let writtenOffQty = 0;
  let writtenOffCost = 0;
  const byMaterial = new Map<string, { name: string; quantity: number }>();

  for (const move of moves) {
    const qty = move.quantity.toNumber();
    if (move.type === "IN") {
      // Цена конкретной поставки приоритетнее текущей цены расходника —
      // закупочные цены меняются, а сводка должна показывать, сколько
      // реально потратили в тот период.
      const price = move.price
        ? move.price.toNumber()
        : move.material.price.toNumber();
      purchased = round2(purchased + qty * price);
    } else {
      writtenOffQty = round3(writtenOffQty + qty);
      writtenOffCost = round2(
        writtenOffCost + qty * move.material.price.toNumber(),
      );
      const entry = byMaterial.get(move.materialId) ?? {
        name: move.material.name,
        quantity: 0,
      };
      entry.quantity = round3(entry.quantity + qty);
      byMaterial.set(move.materialId, entry);
    }
  }

  const top = [...byMaterial.entries()]
    .map(([materialId, v]) => ({ materialId, ...v }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 10);

  return { purchased, writtenOffQty, writtenOffCost, top };
}
