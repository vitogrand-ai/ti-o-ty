/**
 * Планировщик — календарь заказов по датам готовности: что на какой день
 * стоит, на каком этапе и сколько всего в периоде. Формат календаря взят
 * из правок заказчика (п.12): месяц/неделя, навигация по периодам, легенда
 * этапов и карточки заказов внутри дней.
 *
 * Заказ попадает в день по дате готовности; если её нет — по дате выдачи,
 * затем по ожидаемому закрытию. Заказы без единой даты собраны в отдельный
 * список под календарём, чтобы они не потерялись.
 */
import clsx from "clsx";
import { useMemo, useState } from "react";
import { DealDetails } from "../components/DealDetails";
import { Modal } from "../components/Modal";
import { WorkshopDots } from "../components/WorkshopDot";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { money, num } from "../lib/format";
import { useDeals, usePipelines } from "../lib/queries";
import type { Deal, Stage } from "../lib/types";

type ViewMode = "month" | "week";

const WEEKDAYS = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ", "ВС"];
const MONTHS = [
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

/** Сколько заказов показываем в дне до сворачивания в «ещё N». */
const MAX_PER_DAY = 4;

/** Дата, по которой заказ встаёт в календарь. */
function plannedAt(deal: Deal): Date | null {
  const raw = deal.readyAt ?? deal.deliveryAt ?? deal.expectedCloseDate;
  return raw ? new Date(raw) : null;
}

/** Ключ дня «ГГГГ-ММ-ДД» в местном времени (без сдвига по UTC). */
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/** Понедельник недели, в которую попадает дата. */
function startOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const shift = (copy.getDay() + 6) % 7; // воскресенье = 6
  copy.setDate(copy.getDate() - shift);
  return copy;
}

/** Дни сетки: полные недели, покрывающие месяц (или одна неделя). */
function buildGrid(anchor: Date, mode: ViewMode): Date[] {
  const first =
    mode === "week"
      ? startOfWeek(anchor)
      : startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
  const weeks = mode === "week" ? 1 : 6;
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const d = new Date(first);
    d.setDate(first.getDate() + i);
    return d;
  });
}

export function PlannerPage() {
  const pipelines = usePipelines();
  const pipeline =
    pipelines.data?.find((p) => p.isDefault) ?? pipelines.data?.[0];
  const deals = useDeals({ pipelineId: pipeline?.id, limit: 500 });

  const [anchor, setAnchor] = useState(() => new Date());
  const [mode, setMode] = useState<ViewMode>("month");
  const [hideClosed, setHideClosed] = useState(true);
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [openDeal, setOpenDeal] = useState<string | null>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const stages = pipeline?.stages ?? [];
  const stageById = useMemo(
    () => new Map(stages.map((s) => [s.id, s])),
    [stages],
  );

  const grid = useMemo(() => buildGrid(anchor, mode), [anchor, mode]);
  const gridFrom = grid[0];
  const gridTo = grid[grid.length - 1];

  // Заказы периода: фильтры по этапу и завершённости применяем один раз
  const visible = useMemo(() => {
    const all = deals.data?.data ?? [];
    return all.filter((d) => {
      const stage = stageById.get(d.stageId);
      if (hideClosed && stage?.kind !== "OPEN") return false;
      if (stageFilter !== "all" && d.stageId !== stageFilter) return false;
      return true;
    });
  }, [deals.data, stageById, hideClosed, stageFilter]);

  // Раскладываем заказы по дням календаря
  const byDay = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const d of visible) {
      const when = plannedAt(d);
      if (!when) continue;
      const key = dayKey(when);
      const list = map.get(key);
      if (list) list.push(d);
      else map.set(key, [d]);
    }
    return map;
  }, [visible]);

  // Заказы без единой даты — показываем отдельным списком
  const undated = useMemo(
    () => visible.filter((d) => !plannedAt(d)),
    [visible],
  );

  // Сколько заказов и на какую сумму стоит в показанном периоде
  const periodStats = useMemo(() => {
    const from = new Date(gridFrom).getTime();
    const to = new Date(gridTo).getTime() + 86_400_000;
    const inPeriod = visible.filter((d) => {
      const when = plannedAt(d);
      if (!when) return false;
      const t = when.getTime();
      return t >= from && t < to;
    });
    return {
      count: inPeriod.length,
      amount: inPeriod.reduce((acc, d) => acc + d.amount, 0),
    };
  }, [visible, gridFrom, gridTo]);

  const shift = (delta: number) => {
    const next = new Date(anchor);
    if (mode === "week") next.setDate(next.getDate() + delta * 7);
    else next.setMonth(next.getMonth() + delta);
    setAnchor(next);
  };

  const todayKey = dayKey(new Date());
  const currentMonth = anchor.getMonth();

  if (pipelines.isLoading || deals.isLoading) return <Loading />;

  return (
    <div>
      <PageHeader
        title="Планировщик"
        subtitle="Заказы по датам готовности: что на какой день стоит и на каком этапе"
      />

      {/* Навигация по периодам и режим показа */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn px-3"
          aria-label="Предыдущий период"
          onClick={() => shift(-1)}
        >
          ←
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => setAnchor(new Date())}
        >
          Сегодня
        </button>
        <button
          type="button"
          className="btn px-3"
          aria-label="Следующий период"
          onClick={() => shift(1)}
        >
          →
        </button>

        <span className="ml-1 font-display text-lg font-semibold">
          {mode === "week"
            ? `${gridFrom.getDate()}–${gridTo.getDate()} ${MONTHS[gridTo.getMonth()].toLowerCase()} ${gridTo.getFullYear()}`
            : `${MONTHS[currentMonth]} ${anchor.getFullYear()}`}
        </span>

        <div className="ml-2 flex gap-1">
          {(
            [
              ["month", "Месяц"],
              ["week", "Неделя"],
            ] as [ViewMode, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={value === mode ? "btn-primary" : "btn"}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="ml-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={hideClosed}
            onChange={(e) => setHideClosed(e.target.checked)}
          />
          Скрыть завершённые
        </label>

        <span className="ml-auto text-sm text-ink-900/50">
          Заказов в периоде:{" "}
          <span className="font-display font-semibold text-ink-900">
            {num(periodStats.count)}
          </span>
          {periodStats.amount > 0 && (
            <span className="ml-2 text-ink-900/40">
              на {money(periodStats.amount)}
            </span>
          )}
        </span>
      </div>

      {/* Легенда этапов — она же фильтр */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        <button
          type="button"
          className={clsx(
            "rounded-full border px-3 py-1 text-xs transition-colors",
            stageFilter === "all"
              ? "border-brand-500 bg-brand-50 text-brand-700"
              : "border-sand-200 text-ink-900/60 hover:bg-sand-50",
          )}
          onClick={() => setStageFilter("all")}
        >
          Все этапы
        </button>
        {/* В плане только рабочие этапы: закрытые заказы планировать нечего */}
        {stages
          .filter((s) => s.kind === "OPEN")
          .map((s) => (
            <StageChip
              key={s.id}
              stage={s}
              active={stageFilter === s.id}
              onClick={() =>
                setStageFilter((prev) => (prev === s.id ? "all" : s.id))
              }
            />
          ))}
      </div>

      {/* Календарь */}
      <div className="card overflow-hidden">
        <div className="grid grid-cols-7 border-b border-sand-200 bg-sand-50/60">
          {WEEKDAYS.map((w) => (
            <div
              key={w}
              className="px-3 py-2 text-center text-xs font-semibold tracking-wide text-ink-900/45"
            >
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7">
          {grid.map((day) => {
            const key = dayKey(day);
            const list = byDay.get(key) ?? [];
            const isToday = key === todayKey;
            const dimmed = mode === "month" && day.getMonth() !== currentMonth;
            const expanded = expandedDay === key;
            const shown = expanded ? list : list.slice(0, MAX_PER_DAY);

            return (
              <div
                key={key}
                className={clsx(
                  "min-h-28 border-b border-r border-sand-100 p-1.5 last:border-r-0",
                  dimmed && "bg-sand-50/40",
                )}
              >
                <div className="mb-1 flex items-center justify-between px-1">
                  <span
                    className={clsx(
                      "text-xs",
                      isToday
                        ? "grid h-5 w-5 place-items-center rounded-full bg-brand-500 font-semibold text-white"
                        : dimmed
                          ? "text-ink-900/25"
                          : "text-ink-900/50",
                    )}
                  >
                    {day.getDate()}
                  </span>
                  {list.length > 0 && (
                    <span className="text-[11px] text-ink-900/35">
                      {list.length}
                    </span>
                  )}
                </div>

                <div className="space-y-1">
                  {shown.map((d) => {
                    const stage = stageById.get(d.stageId);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        title={`№${d.number} · ${d.client?.name ?? ""} · ${stage?.name ?? ""} · ${money(d.amount)}`}
                        // Цветная полоса слева читается лучше бледной заливки
                        className="block w-full truncate rounded-md border border-sand-200 bg-white px-1.5 py-1 text-left text-[11px] transition-transform hover:-translate-y-px"
                        style={{
                          borderLeft: `3px solid ${stage?.color ?? "#98A2B3"}`,
                          backgroundColor: `${stage?.color ?? "#98A2B3"}12`,
                        }}
                        onClick={() => setOpenDeal(d.id)}
                      >
                        <span className="block truncate">
                          <span className="font-medium">№{d.number}</span>{" "}
                          {d.client?.name ?? d.title}
                        </span>
                        {/* Светофор цеха: по кружку на изделие заказа —
                            тот же индикатор, что в воронке (доработка 8, п. 5) */}
                        <span className="block truncate text-[10px] text-ink-900/60">
                          {d.items
                            ?.map((i) =>
                              [i.itemName, i.product?.name]
                                .filter(Boolean)
                                .join(": "),
                            )
                            .join(" · ") || d.itemName}
                        </span>
                        <WorkshopDots deal={d} size="xs" />
                      </button>
                    );
                  })}

                  {list.length > MAX_PER_DAY && (
                    <button
                      type="button"
                      className="px-1.5 text-[11px] text-ink-900/40 hover:text-brand-600"
                      onClick={() => setExpandedDay(expanded ? null : key)}
                    >
                      {expanded
                        ? "свернуть"
                        : `ещё ${list.length - MAX_PER_DAY}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Заказы без даты готовности — чтобы не выпадали из плана */}
      {undated.length > 0 && (
        <div className="card mt-4 p-5">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">Без даты готовности</h2>
            <p className="text-xs text-ink-900/40">
              проставьте дату — заказ встанет в календарь
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {undated.map((d) => {
              const stage = stageById.get(d.stageId);
              return (
                <button
                  key={d.id}
                  type="button"
                  className="rounded-lg border border-sand-200 bg-white px-2.5 py-1.5 text-sm transition-transform hover:-translate-y-px"
                  style={{
                    borderLeft: `3px solid ${stage?.color ?? "#98A2B3"}`,
                    backgroundColor: `${stage?.color ?? "#98A2B3"}12`,
                  }}
                  onClick={() => setOpenDeal(d.id)}
                >
                  <span className="font-medium">№{d.number}</span>{" "}
                  {d.client?.name ?? d.title}
                  <span className="ml-1.5 text-ink-900/40">
                    {money(d.amount)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {periodStats.count === 0 && undated.length === 0 && (
        <div className="mt-4">
          <EmptyState
            title="В этом периоде заказов нет"
            hint="Переключите период или снимите фильтр по этапу"
          />
        </div>
      )}

      {openDeal && (
        <Modal open onClose={() => setOpenDeal(null)} title="Заказ" size="lg">
          <DealDetails dealId={openDeal} onClose={() => setOpenDeal(null)} />
        </Modal>
      )}
    </div>
  );
}

/** Чип этапа в легенде: цвет этапа + переключение фильтра. */
function StageChip({
  stage,
  active,
  onClick,
}: {
  stage: Stage;
  active: boolean;
  onClick: () => void;
}) {
  const color = stage.color ?? "#667085";
  // Активный чип — заливка цветом этапа, остальные держат читаемый контраст
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors"
      style={{
        borderColor: active ? color : "#D2D7E3",
        backgroundColor: active ? color : "#fff",
        color: active ? "#fff" : "#3F4557",
      }}
      onClick={onClick}
    >
      {!active && (
        <span
          aria-hidden="true"
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: color }}
        />
      )}
      {stage.name}
    </button>
  );
}
