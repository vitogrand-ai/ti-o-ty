/**
 * Раздел «Цех» (доработка 6, пп. 14-15).
 *
 * Слева — заказы, которые лежат в цехе, справа — «Светофор» выбранного:
 * изделия заказа, цвет каждой вещи, комментарий мастера и фото «до»/«после».
 * Кружки в списке дают общую картину смены с одного взгляда: сколько вещей
 * ещё в грязной зоне и сколько уже на финише.
 *
 * Мастерам по химчистке, покраске и ремонту это единственный доступный
 * раздел — поэтому все данные страница берёт из /api/workshop, а не из
 * сделок: денег, клиентской базы и переписки здесь нет намеренно.
 */
import { isMaster as isMasterRole, workshopStatus } from "@crmbase/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { BarcodeScan } from "../components/BarcodeScan";
import { StatusDot, StatusLegend } from "../components/WorkshopDot";
import { WorkshopPanel } from "../components/Workshop";
import { ErrorState, Loading, PageHeader } from "../components/ui";
import { useAuth } from "../lib/auth";
import { date } from "../lib/format";
import { useWorkshopDeals } from "../lib/queries";
import { useFeature } from "../lib/queries7";
import type { WorkshopDeal } from "../lib/types";

export function WorkshopPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { open?: string };
  // Мастеру показываем только цех; офису бывает нужен весь список в работе
  const isMaster = isMasterRole(user?.role);
  const [all, setAll] = useState(false);
  const [workshopFilter, setWorkshopFilter] = useState("own");
  const deals = useWorkshopDeals(isMaster ? false : all);
  const hasBarcodes = useFeature("barcodes");

  if (deals.isLoading) return <Loading />;
  if (deals.isError)
    return (
      <ErrorState
        title="Не удалось загрузить цех"
        onRetry={() => deals.refetch()}
      />
    );

  const rows = (deals.data ?? []).filter(
    (d) =>
      workshopFilter === "all" ||
      (workshopFilter === "own" ? d.ownWorkshop : !d.ownWorkshop),
  );
  const openId =
    search.open && rows.some((d) => d.id === search.open)
      ? search.open
      : rows[0]?.id;
  const open = rows.find((d) => d.id === openId);

  const select = (id: string) =>
    navigate({ to: "/workshop", search: { open: id } });

  return (
    <div>
      <PageHeader
        title="Цех"
        subtitle="Изделия в работе и светофор по каждой вещи"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Доработка 7: сканер этикеток. Мастеру он нужен даже больше,
                чем офису, — вещь в руках, а карточку надо найти за секунду */}
            {hasBarcodes && (
              <BarcodeScan
                onFound={(hit) =>
                  navigate({ to: "/workshop", search: { open: hit.deal.id } })
                }
              />
            )}
            {!isMaster && (
              <button
                type="button"
                className="btn-outline"
                onClick={() => setAll((v) => !v)}
              >
                {all ? "Только цех" : "Все заказы в работе"}
              </button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {[
          ["own", "Наш цех"],
          ["partner", "Партнёрский цех"],
          ["all", "Все цеха"],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={workshopFilter === value ? "btn-primary" : "btn-outline"}
            onClick={() => setWorkshopFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="card p-8 text-center text-sm text-ink-900/50">
          В цехе сейчас пусто — заказы появятся здесь, когда перейдут на этап
          «Цех».
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
          <div className="space-y-2">
            {rows.map((d) => (
              <DealRow
                key={d.id}
                deal={d}
                active={d.id === openId}
                onClick={() => select(d.id)}
              />
            ))}
            <StatusLegend />
          </div>

          <div className="card p-5">
            {open ? (
              <>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold">
                    <span className="mr-2 font-mono text-xs text-ink-900/35">
                      №{open.number}
                    </span>
                    {open.title}
                  </h2>
                  {open.readyAt && (
                    <span className="text-sm text-ink-900/50">
                      готовность: {date(open.readyAt)}
                    </span>
                  )}
                </div>
                <p className="mb-3 text-sm text-ink-900/70">
                  {open.ownWorkshop ? "Наш цех" : "Партнёрский цех"}
                  {open.partnerName ? " · " + open.partnerName : ""}
                </p>
                {open.notes && (
                  <p className="mb-4 rounded-xl bg-sand-100 px-4 py-2.5 text-sm text-ink-900/70">
                    {open.notes}
                  </p>
                )}
                {/* Состав заказа с нумерацией — что именно за вещи в работе */}
                <div className="mb-4 overflow-hidden rounded-xl border border-sand-200">
                  <table className="w-full text-sm">
                    <tbody>
                      {Array.from(
                        new Set(
                          open.items.map(
                            (i) =>
                              [i.itemName, i.itemBrand, i.itemColor]
                                .filter(Boolean)
                                .join(", ") || open.title,
                          ),
                        ),
                      ).map((label, idx) => (
                        <tr
                          key={label}
                          className="border-b border-sand-100 last:border-0"
                        >
                          <td className="w-8 px-3 py-2 font-mono text-xs text-ink-900/35">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2">
                            <span className="block font-medium">{label}</span>
                            <span className="block text-xs text-ink-900/55">
                              {open.items
                                .filter(
                                  (i) =>
                                    ([i.itemName, i.itemBrand, i.itemColor]
                                      .filter(Boolean)
                                      .join(", ") || open.title) === label,
                                )
                                .map((i) =>
                                  [i.product?.name, i.note]
                                    .filter(Boolean)
                                    .join(" · "),
                                )
                                .join("; ")}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {open.items.length === 0 && (
                        <tr>
                          <td className="px-3 py-2 text-ink-900/40">
                            Состав заказа не заполнен
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <WorkshopPanel dealId={open.id} scope="workshop" />
              </>
            ) : (
              <p className="text-sm text-ink-900/40">Выберите заказ слева.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Строка списка: номер, название и кружки всех изделий заказа. */
function DealRow({
  deal,
  active,
  onClick,
}: {
  deal: WorkshopDeal;
  active: boolean;
  onClick: () => void;
}) {
  // Самая «отстающая» вещь задаёт статус всего заказа
  const worst = deal.workshop[0]?.status ?? "GRAY";
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "card w-full p-3 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5",
        active && "ring-2 ring-brand-500",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-semibold">
          <span className="mr-1.5 font-mono text-xs text-ink-900/35">
            №{deal.number}
          </span>
          {deal.title}
        </span>
        {deal.readyAt && (
          <span className="shrink-0 text-xs text-ink-900/40">
            {date(deal.readyAt)}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {deal.workshop.map((w) => (
          <StatusDot key={w.label} size="sm" status={w.status} />
        ))}
        <span className="ml-1 text-xs text-ink-900/45">
          {workshopStatus(worst).stage}
        </span>
      </div>
    </button>
  );
}
