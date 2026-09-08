/**
 * Изделия заказа со штрих-кодами (доработка 7, п. 4) — работа с базой.
 *
 * Зачем отдельная таблица, если «Светофор» уже перечисляет изделия: этикетку
 * наклеивают на конкретную пару, а «Светофор» живёт в JSON-поле заказа и при
 * редактировании карточки переписывается целиком. Код на наклейке обязан
 * пережить любое такое переписывание, поэтому изделия закреплены строками с
 * постоянным номером позиции: `DealUnit.position` — часть штрих-кода и не
 * меняется, пока изделие не убрали из заказа.
 *
 * Синхронизация односторонняя: источник правды по составу — «Светофор» и
 * позиции заказа, строки только следуют за ними. Правило «что печатать»
 * лежит в `unitRules.ts` без prisma и покрыто тестом.
 */
import { makeBarcode, parseBarcode } from "@crmbase/shared";
import { prisma } from "../db";
import { unitLabelsOf } from "./unitRules";

/**
 * Приводит строки изделий в соответствие с составом заказа и возвращает их
 * для печати.
 *
 * Позиция, которая была и осталась, сохраняет свой штрих-код: наклейка на
 * вещи не должна «протухнуть» из-за правки соседней строки. Лишние строки в
 * конце удаляются — узнать, печатали ли по ним этикетку, невозможно, а
 * состав заказа правит приёмщик, который эти наклейки и переклеит.
 */
export async function syncUnits(dealId: string) {
  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      number: true,
      workshopState: true,
      itemName: true,
      itemBrand: true,
      itemColor: true,
      items: {
        select: {
          itemName: true,
          itemBrand: true,
          itemColor: true,
          quantity: true,
        },
      },
    },
  });
  if (!deal) return [];

  const wanted = unitLabelsOf(deal);
  const existing = await prisma.dealUnit.findMany({
    where: { dealId },
    orderBy: { position: "asc" },
  });

  await prisma.$transaction(async (tx) => {
    for (const [index, w] of wanted.entries()) {
      const current = existing.find((u) => u.position === index);
      if (!current) {
        await tx.dealUnit.create({
          data: {
            dealId,
            position: index,
            label: w.label,
            status: w.status,
            // Номер в коде человекочитаемый, поэтому с единицы, а не с нуля
            barcode: makeBarcode(deal.number, index + 1),
          },
        });
        continue;
      }
      if (current.label !== w.label || current.status !== w.status) {
        await tx.dealUnit.update({
          where: { id: current.id },
          data: { label: w.label, status: w.status },
        });
      }
    }

    const extra = existing.filter((u) => u.position >= wanted.length);
    if (extra.length > 0) {
      await tx.dealUnit.deleteMany({
        where: { id: { in: extra.map((e) => e.id) } },
      });
    }
  });

  return prisma.dealUnit.findMany({
    where: { dealId },
    orderBy: { position: "asc" },
  });
}

/** Что нашли по отсканированному коду. */
export interface ScanHit {
  /** Изделие, если код полный и строка существует */
  unit: {
    id: string;
    position: number;
    label: string;
    status: string;
    barcode: string;
  } | null;
  /** Заказ — то, ради чего сканируют */
  deal: {
    id: string;
    number: number;
    title: string;
    stageName: string;
    clientName: string;
  };
}

/**
 * Поиск заказа по коду с наклейки.
 *
 * Понимает и полный код (`TIO000123-01`), и просто номер заказа: сканер
 * иногда не считывает наклейку, и приёмщик набирает цифры руками. Ответ
 * всегда про заказ — изделие уточняет, о какой именно вещи речь.
 */
export async function findByBarcode(raw: string): Promise<ScanHit | null> {
  const code = raw.trim().toUpperCase();
  if (!code) return null;

  const parsed = parseBarcode(code);
  const number = parsed
    ? parsed.dealNumber
    : Number(code.replace(/\D/g, "") || Number.NaN);
  if (!Number.isFinite(number)) return null;

  const deal = await prisma.deal.findUnique({
    where: { number },
    select: {
      id: true,
      number: true,
      title: true,
      stage: { select: { name: true } },
      client: { select: { name: true } },
    },
  });
  if (!deal) return null;

  const unit = parsed
    ? await prisma.dealUnit.findUnique({
        where: { barcode: code },
        select: {
          id: true,
          position: true,
          label: true,
          status: true,
          barcode: true,
        },
      })
    : null;

  return {
    unit,
    deal: {
      id: deal.id,
      number: deal.number,
      title: deal.title,
      stageName: deal.stage.name,
      clientName: deal.client.name,
    },
  };
}
