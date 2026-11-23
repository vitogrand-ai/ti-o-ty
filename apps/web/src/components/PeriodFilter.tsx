/**
 * Фильтр периода для аналитических страниц (дашборд, финансы):
 * пресеты «Сегодня…Всё время» + произвольный диапазон дат.
 * «Месяц» — как в VIVA RENT: конкретный календарный месяц, при нажатии
 * появляются выпадашки года и месяца (по умолчанию — текущий).
 * Отдаёт Period для хуков аналитики и granularity для графиков.
 */
import clsx from "clsx";
import { useMemo, useState } from "react";
import { toDateInput } from "../lib/format";
import type { Period } from "../lib/queries";

export type PresetKey = "today" | "week" | "month" | "year" | "all" | "custom";

const PRESETS: { key: PresetKey; label: string; days?: number }[] = [
  { key: "today", label: "Сегодня", days: 0 },
  { key: "week", label: "Неделя", days: 6 },
  { key: "month", label: "Месяц" },
  { key: "year", label: "Год", days: 364 },
  { key: "all", label: "Всё время" },
  { key: "custom", label: "Период" },
];

const MONTH_NAMES = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

/** «2026-08» текущего месяца — значение по умолчанию для выбора месяца */
const thisMonth = () => toDateInput(new Date()).slice(0, 7);

export interface PeriodState {
  preset: PresetKey;
  setPreset: (k: PresetKey) => void;
  customFrom: string;
  setCustomFrom: (v: string) => void;
  customTo: string;
  setCustomTo: (v: string) => void;
  /** Выбранный месяц в формате «ГГГГ-ММ» */
  month: string;
  setMonth: (v: string) => void;
  period: Period;
  granularity: "day" | "month";
}

export function usePeriodFilter(initial: PresetKey = "month"): PeriodState {
  const [preset, setPreset] = useState<PresetKey>(initial);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [month, setMonth] = useState(thisMonth);

  const { period, granularity } = useMemo(() => {
    const today = toDateInput(new Date());
    if (preset === "all")
      return { period: {} as Period, granularity: "month" as const };

    // Конкретный календарный месяц: с первого числа по последнее
    if (preset === "month") {
      const [y, m] = month.split("-").map(Number);
      if (!y || !m)
        return { period: {} as Period, granularity: "day" as const };
      const last = new Date(y, m, 0).getDate(); // 0-й день следующего = последний текущего
      return {
        period: {
          from: `${month}-01`,
          to: `${month}-${String(last).padStart(2, "0")}T23:59:59`,
        },
        granularity: "day" as const,
      };
    }

    if (preset === "custom") {
      const from = customFrom || undefined;
      const to = customTo || undefined;
      const spanDays =
        from && to
          ? (new Date(to).getTime() - new Date(from).getTime()) / 86400000
          : Infinity;
      return {
        period: { from, to: to ? `${to}T23:59:59` : undefined },
        granularity: (spanDays <= 62 ? "day" : "month") as "day" | "month",
      };
    }
    const def = PRESETS.find((p) => p.key === preset);
    const from = new Date();
    from.setDate(from.getDate() - (def?.days ?? 0));
    return {
      period: { from: toDateInput(from), to: `${today}T23:59:59` },
      granularity: ((def?.days ?? 0) <= 62 ? "day" : "month") as
        | "day"
        | "month",
    };
  }, [preset, customFrom, customTo, month]);

  return {
    preset,
    setPreset,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    month,
    setMonth,
    period,
    granularity,
  };
}

/** Выпадашки года и месяца для пресета «Месяц» (как в VIVA RENT) */
function MonthSelects({ state }: { state: PeriodState }) {
  const curYear = new Date().getFullYear();
  const [yearStr, monthStr] = state.month.split("-");
  const year = Number(yearStr) || curYear;
  const monthNum = Number(monthStr) || new Date().getMonth() + 1;
  // Последние три года + выбранный (если ушли дальше по данным)
  const years = [...new Set([curYear, curYear - 1, curYear - 2, year])].sort(
    (a, b) => b - a,
  );
  const set = (y: number, m: number) =>
    state.setMonth(`${y}-${String(m).padStart(2, "0")}`);

  return (
    <>
      <select
        aria-label="Год"
        className="input !w-auto py-2"
        value={year}
        onChange={(e) => set(Number(e.target.value), monthNum)}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
      <select
        aria-label="Месяц"
        className="input !w-auto py-2"
        value={monthNum}
        onChange={(e) => set(year, Number(e.target.value))}
      >
        {MONTH_NAMES.map((nm, i) => (
          <option key={nm} value={i + 1}>
            {nm}
          </option>
        ))}
      </select>
    </>
  );
}

export function PeriodFilter({ state }: { state: PeriodState }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex max-w-full flex-wrap rounded-xl border border-sand-200 bg-white p-1 shadow-card">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => state.setPreset(p.key)}
            className={clsx(
              "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              state.preset === p.key
                ? "bg-brand-500 text-white shadow-brand"
                : "text-ink-900/55 hover:bg-sand-100",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      {state.preset === "month" && <MonthSelects state={state} />}
      {state.preset === "custom" && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Период с"
            type="date"
            className="input w-36"
            value={state.customFrom}
            onChange={(e) => state.setCustomFrom(e.target.value)}
          />
          <span className="text-ink-900/40">—</span>
          <input
            aria-label="Период по"
            type="date"
            className="input w-36"
            value={state.customTo}
            onChange={(e) => state.setCustomTo(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}
