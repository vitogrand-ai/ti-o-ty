/**
 * Поле с автозаполнением для полей изделия.
 *
 * Подсказки собираются из двух источников: статический справочник (типовые
 * изделия, палитра цветов, известные бренды) и история заказов мастерской.
 * Для бренда дополнительно работает перевод русского написания в канон:
 * «найк» → «Nike». Замена происходит по клику, Enter, Tab или уходу из поля,
 * поэтому вручную исправлять раскладку не нужно.
 */
import { normalizeBrand, suggestBrands } from "@crmbase/shared";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useItemSuggest } from "../lib/queries";

export function SuggestInput({
  field,
  value,
  onChange,
  placeholder,
  ariaLabel,
  staticOptions = [],
  className,
}: {
  field: "item" | "brand" | "color";
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  ariaLabel: string;
  /** Справочник, который показываем до ввода и мешаем с историей */
  staticOptions?: readonly string[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState(value);
  const boxRef = useRef<HTMLDivElement>(null);

  // История подтягивается с задержкой, чтобы не дёргать сервер на каждую букву
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), 250);
    return () => clearTimeout(t);
  }, [value]);

  // Клик мимо поля закрывает список
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const history = useItemSuggest(field, debounced).data ?? [];

  const options = useMemo(() => {
    const q = value.trim().toLowerCase();
    const out = new Set<string>();
    // Для бренда первым идёт канон по русскому вводу — ради него всё и затевалось
    if (field === "brand") for (const b of suggestBrands(value)) out.add(b);
    for (const h of history) if (!q || h.toLowerCase().includes(q)) out.add(h);
    for (const s of staticOptions)
      if (!q || s.toLowerCase().startsWith(q)) out.add(s);
    return [...out].slice(0, 8);
  }, [value, history, staticOptions, field]);

  /** Бренд, к которому приведётся текущий ввод (подсказка «→ Nike») */
  const canon =
    field === "brand" && value.trim() ? normalizeBrand(value.trim()) : null;
  const willReplace = canon && canon !== value.trim() ? canon : null;

  const commit = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <div className="relative" ref={boxRef}>
      <input
        aria-label={ariaLabel}
        className={clsx("input", className)}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === "Tab") && willReplace) {
            if (e.key === "Enter") e.preventDefault();
            commit(willReplace);
          }
          if (e.key === "Escape") setOpen(false);
        }}
        // Уход из поля приводит бренд к канону: «найк» сохранится как «Nike»
        onBlur={() => {
          if (willReplace) onChange(willReplace);
        }}
      />

      {willReplace && (
        <p className="mt-1 text-xs text-brand-600">
          Enter → <span className="font-semibold">{willReplace}</span>
        </p>
      )}

      {open && options.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-sand-200 bg-white py-1 shadow-float">
          {options.map((o) => (
            <li key={o}>
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left text-sm transition-colors hover:bg-sand-50"
                // mousedown, а не click: onBlur не должен успеть закрыть список
                onMouseDown={(e) => {
                  e.preventDefault();
                  commit(o);
                }}
              >
                {o}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
