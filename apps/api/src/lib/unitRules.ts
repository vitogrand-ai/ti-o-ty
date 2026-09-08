/**
 * Состав изделий заказа для этикеток (доработка 7, п. 4) — чистая логика.
 *
 * Вынесено отдельно от `units.ts` по конвенции проекта: здесь нет prisma,
 * поэтому правило «сколько наклеек печатать и что на них написать»
 * проверяется юнит-тестом без Docker и без базы.
 */
import {
  WORKSHOP_DEFAULT_STATUS,
  type WorkshopItemState,
} from "@crmbase/shared";

/** Одно изделие: подпись на наклейке и его статус в цехе. */
export interface UnitLabel {
  label: string;
  status: string;
}

/** Подпись изделия: «Кроссовки, Nike, Чёрный» — как в цехе и на фото. */
export function itemLabel(i: {
  itemName?: string | null;
  itemBrand?: string | null;
  itemColor?: string | null;
}): string {
  return [i.itemName, i.itemBrand, i.itemColor]
    .map((s) => s?.trim() ?? "")
    .filter(Boolean)
    .join(", ");
}

/** Разбор «Светофора» из JSON-поля заказа. Чужой формат молча игнорируем. */
export function parseWorkshopState(raw: unknown): WorkshopItemState[] {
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
 * Список изделий заказа в порядке, который задаёт номер в штрих-коде.
 *
 * Приоритет источников:
 *  1. «Светофор» — если по заказу уже работали в цехе, он точнее всего
 *     описывает, сколько физических вещей приняли;
 *  2. позиции заказа — количество 3 в позиции означает три вещи, значит и
 *     наклеек нужно три;
 *  3. поля карточки — старые заказы без позиций описывают изделие прямо в
 *     сделке.
 */
export function unitLabelsOf(deal: {
  workshopState?: unknown;
  itemName?: string | null;
  itemBrand?: string | null;
  itemColor?: string | null;
  items?: {
    itemName?: string | null;
    itemBrand?: string | null;
    itemColor?: string | null;
    quantity?: unknown;
  }[];
}): UnitLabel[] {
  const state = parseWorkshopState(deal.workshopState);
  if (state.length > 0) {
    return state.map((s) => ({ label: s.label, status: s.status }));
  }

  const out: UnitLabel[] = [];
  for (const i of deal.items ?? []) {
    const label = itemLabel(i) || "Изделие";
    const raw = Number(i.quantity);
    // Дробные количества (часы, м²) не превращаем в пачку наклеек: такая
    // позиция описывает работу, а не отдельные вещи, — печатаем одну.
    const count = Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
    for (let n = 0; n < count; n += 1) {
      out.push({ label, status: WORKSHOP_DEFAULT_STATUS });
    }
  }
  if (out.length > 0) return out;

  const fallback = itemLabel(deal);
  return fallback ? [{ label: fallback, status: WORKSHOP_DEFAULT_STATUS }] : [];
}
