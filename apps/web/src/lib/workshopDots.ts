/**
 * Кружки светофора заказа для воронки и планировщика (доработка 8, пп. 4-5).
 *
 * Владелец хочет видеть цех, не открывая карточку: сколько в заказе изделий —
 * столько кружков, цвет тот же, что в разделе «Цех». Статусы лежат в
 * `Deal.workshopState` (по одной записи на изделие), список изделий — в
 * позициях заказа; здесь их сводят так же, как это делает `stateFor` на
 * сервере: сохранённый цвет по подписи изделия, а если его нет — серый.
 */
import { WORKSHOP_DEFAULT_STATUS, workshopStatus } from "@crmbase/shared";
import type { Deal, DealItem } from "./types";

/** Подпись изделия: «Кроссовки, Nike, Чёрный» — общая для фото и светофора. */
export function dealItemLabel(i: {
  itemName?: string | null;
  itemBrand?: string | null;
  itemColor?: string | null;
}): string {
  return [i.itemName, i.itemBrand, i.itemColor]
    .map((s) => s?.trim() ?? "")
    .filter(Boolean)
    .join(", ");
}

/** Уникальные подписи изделий заказа — варианты привязки фото. */
export function dealItemLabels(items: DealItem[] | undefined): string[] {
  const out: string[] = [];
  for (const i of items ?? []) {
    const label = dealItemLabel(i);
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

/** Сохранённый светофор: чужой формат молча игнорируем. */
function savedStatuses(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(raw)) return map;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.label !== "string") continue;
    map.set(
      r.label,
      typeof r.status === "string" ? r.status : WORKSHOP_DEFAULT_STATUS,
    );
  }
  return map;
}

export interface WorkshopDot {
  label: string;
  hex: string;
  /** «Жёлтый — Сушка»: уходит в подсказку кружка */
  title: string;
}

/**
 * Кружки заказа: по одному на изделие. Заказ без разложенного состава — одна
 * строка по названию сделки, как в разделе «Цех».
 */
export function dealWorkshopDots(deal: Deal): WorkshopDot[] {
  const saved = savedStatuses(deal.workshopState);
  const labels = dealItemLabels(deal.items);
  if (labels.length === 0) labels.push(deal.title);

  return labels.map((label) => {
    const s = workshopStatus(saved.get(label) ?? WORKSHOP_DEFAULT_STATUS);
    return { label, hex: s.hex, title: `${label}: ${s.name} — ${s.stage}` };
  });
}
