/**
 * Цвета изделия — их бывает несколько: «белый, чёрный, красный».
 *
 * Выбранные цвета показываем чипами с образцом краски, добавляем из палитры
 * (@crmbase/shared) или вписываем свой — тогда подсказки берутся из истории
 * заказов, как в обычном поле изделия. Наружу отдаём строку через запятую:
 * так цвет печатается в квитанции и ищется в подсказках без правки схемы.
 */
import { ITEM_COLORS } from "@crmbase/shared";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useItemSuggest } from "../lib/queries";

/** Строка «белый, чёрный» → список цветов без пустых и дублей */
export function parseColors(value: string): string[] {
  const out: string[] = [];
  for (const raw of value.split(",")) {
    const c = raw.trim();
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out;
}

/** Образец краски для чипа: из палитры по названию, иначе — нейтральный */
function hexFor(name: string): string {
  const found = ITEM_COLORS.find(
    (c) => c.name.toLowerCase() === name.trim().toLowerCase(),
  );
  return found?.hex || "";
}

function Swatch({ name }: { name: string }) {
  const hex = hexFor(name);
  return (
    <span
      aria-hidden="true"
      className={clsx(
        "h-3 w-3 shrink-0 rounded-full border border-ink-900/15",
        // «Мультиколор» и произвольный цвет — радужный образец
        !hex && "bg-[conic-gradient(#d22b2b,#f2c230,#3e8e5a,#2a4ba0,#d22b2b)]",
      )}
      style={hex ? { backgroundColor: hex } : undefined}
    />
  );
}

export function ColorMultiInput({
  value,
  onChange,
  ariaLabel = "Цвета изделия",
}: {
  value: string;
  onChange: (v: string) => void;
  ariaLabel?: string;
}) {
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  const colors = useMemo(() => parseColors(value), [value]);

  // История цветов подтягивается с задержкой — не дёргаем сервер на каждую букву
  useEffect(() => {
    const t = setTimeout(() => setDebounced(draft), 250);
    return () => clearTimeout(t);
  }, [draft]);

  // Клик мимо поля закрывает палитру
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const history = useItemSuggest("color", debounced).data ?? [];

  const options = useMemo(() => {
    const q = draft.trim().toLowerCase();
    const taken = new Set(colors.map((c) => c.toLowerCase()));
    const out: string[] = [];
    const add = (name: string) => {
      const key = name.toLowerCase();
      if (taken.has(key) || out.some((o) => o.toLowerCase() === key)) return;
      if (q && !key.includes(q)) return;
      out.push(name);
    };
    for (const c of ITEM_COLORS) add(c.name);
    // История заказов может знать цвета, которых нет в палитре
    for (const h of history) add(h);
    return out.slice(0, 24);
  }, [draft, colors, history]);

  const commit = (list: string[]) => onChange(list.join(", "));

  const add = (name: string) => {
    const c = name.trim();
    if (!c) return;
    if (!colors.some((x) => x.toLowerCase() === c.toLowerCase()))
      commit([...colors, c]);
    setDraft("");
  };

  const drop = (name: string) => commit(colors.filter((c) => c !== name));

  return (
    <div className="relative" ref={boxRef}>
      <div
        className={clsx(
          "input flex min-h-9 flex-wrap items-center gap-1 py-1",
          open && "ring-2 ring-brand-200",
        )}
      >
        {colors.map((c) => (
          <span
            key={c}
            className="flex items-center gap-1 rounded-md bg-sand-100 py-0.5 pl-1.5 pr-1 text-xs"
          >
            <Swatch name={c} />
            <span className="max-w-24 truncate">{c}</span>
            <button
              type="button"
              aria-label={`Убрать цвет ${c}`}
              className="text-ink-900/35 transition-colors hover:text-rose-600"
              onClick={() => drop(c)}
            >
              ✕
            </button>
          </span>
        ))}
        <input
          aria-label={ariaLabel}
          className="min-w-16 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-ink-900/35"
          placeholder={colors.length === 0 ? "Цвет" : ""}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add(draft);
            }
            // Backspace на пустом поле снимает последний цвет
            if (e.key === "Backspace" && !draft && colors.length > 0)
              drop(colors[colors.length - 1]);
            if (e.key === "Escape") setOpen(false);
          }}
          // Уход из поля не должен терять недобранный текст
          onBlur={() => add(draft)}
        />
      </div>

      {open && options.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-sand-200 bg-white py-1 shadow-float">
          {options.map((o) => (
            <li key={o}>
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-sand-50"
                // mousedown, а не click: onBlur не должен успеть закрыть список
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(o);
                }}
              >
                <Swatch name={o} />
                {o}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
