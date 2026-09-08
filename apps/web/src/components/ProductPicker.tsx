import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Category, Product } from "../lib/types";

/**
 * Выбор услуги в составе заказа: кнопка с текущим выбором + выпадающий список
 * с поиском по названию/артикулу/категории, сгруппированный по категориям
 * каталога. Цену намеренно не показываем — она подставляется в поле «Цена»
 * справа (правка заказчика). Внизу — добавление новой услуги прямо из поиска
 * с выбором категории, если услуги ещё нет в каталоге.
 * Смоделирован по ClientPicker, чтобы выборы работали одинаково.
 */
export function ProductPicker({
  products,
  categories = [],
  value,
  onChange,
  onCreate,
}: {
  products: Product[];
  categories?: Category[];
  value: string;
  onChange: (id: string) => void;
  /** Создать услугу с таким названием и категорией и выбрать её */
  onCreate?: (name: string, categoryId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  const selected = products.find((p) => p.id === value) ?? null;

  // Закрытие по клику вне компонента
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Фильтр + группировка по категориям («Без категории» — в конце)
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = needle
      ? products.filter((p) =>
          `${p.name} ${p.sku ?? ""} ${p.category?.name ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : products;
    const byCat = new Map<string, { name: string; items: Product[] }>();
    for (const p of filtered) {
      const key = p.categoryId ?? "";
      const group = byCat.get(key) ?? {
        name: p.category?.name ?? "Без категории",
        items: [],
      };
      group.items.push(p);
      byCat.set(key, group);
    }
    return [...byCat.entries()]
      .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : 0))
      .map(([key, g]) => ({ key, ...g }));
  }, [products, q]);

  const empty = groups.length === 0;

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };

  // Добавление показываем, когда введено название и точного совпадения нет
  const canCreate =
    !!onCreate &&
    q.trim().length >= 2 &&
    !products.some((p) => p.name.toLowerCase() === q.trim().toLowerCase());

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        aria-label="Услуга"
        onClick={() => setOpen((v) => !v)}
        className="input flex items-center justify-between gap-2 text-left"
      >
        {selected ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{selected.name}</span>
            {selected.category && (
              <span className="shrink-0 truncate rounded-full bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">
                {selected.category.name}
              </span>
            )}
          </span>
        ) : (
          <span className="text-ink-900/40">— выберите услугу —</span>
        )}
        <span className="shrink-0 text-xs text-ink-900/30">▾</span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-sand-200 bg-white shadow-float">
          <div className="border-b border-sand-100 p-2">
            <input
              autoFocus
              className="input py-2 text-sm"
              placeholder="Поиск: услуга, артикул, категория…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="max-h-72 overflow-y-auto">
            {empty && !canCreate && (
              <p className="px-3 py-6 text-center text-sm text-ink-900/40">
                Ничего не найдено
              </p>
            )}
            {groups.map((g) => (
              <div key={g.key || "none"}>
                <p className="sticky top-0 bg-sand-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-900/40">
                  {g.name}
                </p>
                {g.items.map((p) => {
                  const active = p.id === value;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => pick(p.id)}
                      className={clsx(
                        "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors",
                        active ? "bg-brand-50" : "hover:bg-sand-50",
                      )}
                    >
                      <span className="min-w-0 truncate font-medium">
                        {p.name}
                      </span>
                      {p.unit && (
                        <span className="shrink-0 text-[11px] text-ink-900/40">
                          за {p.unit}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {canCreate && (
            <div className="flex items-center gap-2 border-t border-sand-100 bg-white p-2">
              {categories.length > 0 && (
                <select
                  aria-label="Категория новой услуги"
                  className="input !w-40 py-2 text-sm"
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                >
                  <option value="">Без категории</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => {
                  onCreate?.(q.trim(), newCategoryId);
                  setOpen(false);
                  setQ("");
                }}
                className="min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-left text-sm font-semibold text-brand-600 transition-colors hover:bg-brand-50"
              >
                + Добавить «{q.trim()}»
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
