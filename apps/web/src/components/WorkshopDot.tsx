/**
 * Кружок «Светофора» цеха (доработка 6, пп. 13-14).
 *
 * Вынесен отдельным модулем от панели светофора: кружки рисует и воронка с
 * планировщиком, и сама панель — общий файл замкнул бы импорты в кольцо.
 */
import { WORKSHOP_STATUSES, workshopStatus } from "@crmbase/shared";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import type { Deal } from "../lib/types";
import { dealWorkshopDots } from "../lib/workshopDots";

/** Кружок статуса: клик открывает палитру из пяти цветов светофора. */
export function StatusDot({
  status,
  onChange,
  size = "md",
  label,
}: {
  status: string;
  onChange?: (code: string) => void;
  size?: "sm" | "md";
  /** Подпись изделия — уходит в aria-label, чтобы кнопки различались */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const current = workshopStatus(status);

  // Клик мимо палитры закрывает её — модального окна здесь не нужно
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const dot = (
    <span
      className={clsx(
        "block rounded-full border border-ink-900/20 shadow-sm",
        size === "sm" ? "h-3.5 w-3.5" : "h-5 w-5",
      )}
      style={{ backgroundColor: current.hex }}
    />
  );

  if (!onChange) {
    return <span title={`${current.name} — ${current.stage}`}>{dot}</span>;
  }

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        aria-label={`Цвет светофора${label ? ` — ${label}` : ""}: ${current.name} (${current.stage})`}
        title={`${current.name} — ${current.stage}`}
        className="grid place-items-center rounded-full p-0.5 transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
        onClick={() => setOpen((v) => !v)}
      >
        {dot}
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded-xl border border-sand-200 bg-white p-1 shadow-lg">
          {WORKSHOP_STATUSES.map((s) => (
            <button
              key={s.code}
              type="button"
              className={clsx(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-sand-50",
                s.code === current.code && "bg-sand-100",
              )}
              onClick={() => {
                onChange(s.code);
                setOpen(false);
              }}
            >
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-ink-900/20"
                style={{ backgroundColor: s.hex }}
              />
              <span className="font-medium">{s.name}</span>
              <span className="ml-auto text-ink-900/40">{s.stage}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Полоска кружков заказа для воронки и планировщика (доработка 8, пп. 4-5):
 * сколько в заказе изделий — столько кружков, цвета те же, что в «Цехе».
 * Только показ: цвет ставит мастер в цехе или карточка заказа.
 */
export function WorkshopDots({
  deal,
  size = "sm",
}: {
  deal: Deal;
  size?: "xs" | "sm";
}) {
  const dots = dealWorkshopDots(deal);
  if (dots.length === 0) return null;

  return (
    <span className="flex flex-wrap items-center gap-1">
      {dots.map((d) => (
        <span
          key={d.label}
          title={d.title}
          className={clsx(
            "block rounded-full border border-ink-900/20 shadow-sm",
            size === "xs" ? "h-2 w-2" : "h-2.5 w-2.5",
          )}
          style={{ backgroundColor: d.hex }}
        />
      ))}
    </span>
  );
}

/** Легенда цветов — печатается внизу карточки, как просил владелец. */
export function StatusLegend() {
  return (
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-900/45">
      {WORKSHOP_STATUSES.map((s) => (
        <span key={s.code} className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-full border border-ink-900/20"
            style={{ backgroundColor: s.hex }}
          />
          {s.name} — {s.stage}
        </span>
      ))}
    </p>
  );
}
