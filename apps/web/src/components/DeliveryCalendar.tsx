import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import type { DeliveryRow } from "../lib/types7";
import { DELIVERY_KIND_LABELS, DELIVERY_STATUS_LABELS } from "@crmbase/shared";

export function DeliveryCalendar({
  date,
  onSelect,
}: {
  date: string;
  onSelect: (day: string) => void;
}) {
  const [month, setMonth] = useState(date.slice(0, 7));
  const query = useQuery({
    queryKey: ["delivery", "calendar", month],
    queryFn: () => api.get<DeliveryRow[]>("/delivery?month=" + month),
  });
  const [year, number] = month.split("-").map(Number);
  const count = new Date(year!, number!, 0).getDate();
  const offset = (new Date(year!, number! - 1, 1).getDay() + 6) % 7;
  const dateOf = (day: number) => month + "-" + String(day).padStart(2, "0");
  const stamp = (value: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(
      new Date(value),
    );
  return (
    <section className="mb-5">
      <label className="label mb-3">
        <span className="block">Календарь доставок</span>
        <input
          className="input mt-1 max-w-52"
          type="month"
          value={month}
          onChange={(e) => {
            if (e.target.value) setMonth(e.target.value);
          }}
        />
      </label>
      {query.isError ? (
        <button
          type="button"
          className="btn-outline"
          onClick={() => void query.refetch()}
        >
          Повторить загрузку календаря
        </button>
      ) : (
        <div className="overflow-x-auto">
          <div className="grid min-w-[700px] grid-cols-7 border-l border-t border-sand-200 bg-white">
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => (
              <div
                key={d}
                className="border-b border-r border-sand-200 p-2 text-xs font-semibold"
              >
                {d}
              </div>
            ))}
            {Array.from({ length: offset }, (_, i) => (
              <div
                key={"empty" + i}
                className="border-b border-r border-sand-200 bg-sand-50"
              />
            ))}
            {Array.from({ length: count }, (_, i) => i + 1).map((day) => (
              <div
                key={day}
                className={
                  "min-h-24 border-b border-r border-sand-200 p-2 " +
                  (dateOf(day) === date ? "bg-brand-50" : "")
                }
              >
                <button
                  type="button"
                  className="text-sm font-semibold hover:underline"
                  aria-label={"Открыть маршрут " + dateOf(day)}
                  onClick={() => onSelect(dateOf(day))}
                >
                  {day}
                </button>
                {(query.data ?? [])
                  .filter(
                    (r) => r.plannedAt && stamp(r.plannedAt) === dateOf(day),
                  )
                  .map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      title={DELIVERY_STATUS_LABELS[r.status]}
                      className="mt-1 block w-full rounded bg-sand-100 p-1 text-left text-[11px]"
                      onClick={() => onSelect(dateOf(day))}
                    >
                      <b>
                        {new Date(r.plannedAt!).toLocaleTimeString("ru", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Europe/Moscow",
                        })}{" "}
                        · №{r.deal.number}
                      </b>
                      <span className="block">
                        {DELIVERY_KIND_LABELS[r.kind]}
                      </span>
                      <span className="block">
                        {r.address || "Адрес не указан"}
                      </span>
                      <span className="block">{r.courier?.name}</span>
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {query.isLoading && (
        <p role="status" className="mt-2 text-sm">
          Загружаем календарь…
        </p>
      )}
    </section>
  );
}
