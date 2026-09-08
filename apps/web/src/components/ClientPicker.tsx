import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { Client } from "../lib/types";

/** Только цифры телефона — для поиска по номеру без учёта +7/скобок/пробелов */
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Быстрый выбор клиента: кнопка с текущим выбором + выпадающий список
 * с поиском (по имени, телефону, компании, ИНН). Внизу — «+ Новый клиент».
 * Смоделирован по EquipmentPicker, чтобы выбор клиента и оборудования
 * работали одинаково.
 */
export function ClientPicker({
  clients,
  value,
  onChange,
  onCreateNew,
}: {
  clients: Client[];
  value: string;
  onChange: (id: string) => void;
  onCreateNew?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  const selected = clients.find((c) => c.id === value) ?? null;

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

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return clients;
    const numNeedle = digits(needle);
    return clients.filter((c) => {
      const hay = `${c.name} ${c.company ?? ""} ${c.inn ?? ""}`.toLowerCase();
      if (hay.includes(needle)) return true;
      // Поиск по телефону — сравниваем только цифры
      return !!numNeedle && !!c.phone && digits(c.phone).includes(numNeedle);
    });
  }, [clients, q]);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="input flex items-center justify-between gap-2 text-left"
      >
        {selected ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{selected.name}</span>
            {selected.company && (
              <span className="shrink-0 truncate rounded-full bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">
                {selected.company}
              </span>
            )}
          </span>
        ) : (
          <span className="text-ink-900/40">— выберите клиента —</span>
        )}
        <span className="shrink-0 text-xs text-ink-900/30">▾</span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-sand-200 bg-white shadow-float">
          <div className="border-b border-sand-100 p-2">
            <input
              autoFocus
              className="input py-2 text-sm"
              placeholder="Поиск: имя, телефон, компания, ИНН…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="max-h-72 overflow-y-auto">
            {filtered.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-ink-900/40">
                Ничего не найдено
              </p>
            )}
            {filtered.map((c) => {
              const active = c.id === value;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => pick(c.id)}
                  className={clsx(
                    "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors",
                    active ? "bg-brand-50" : "hover:bg-sand-50",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {c.name}
                      {c.company && (
                        <span className="ml-1.5 font-normal text-ink-900/45">
                          · {c.company}
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] text-ink-900/40">
                      {c.phone || "без телефона"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {onCreateNew && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onCreateNew();
              }}
              className="w-full border-t border-sand-100 bg-white px-3 py-2.5 text-left text-sm font-semibold text-brand-600 transition-colors hover:bg-brand-50"
            >
              + Новый клиент
            </button>
          )}
        </div>
      )}
    </div>
  );
}
