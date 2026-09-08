/**
 * Маркетинг (бывшее «Продвижение», доработка 6, пп. 9-10): отдача рекламных
 * источников с расходами по каналам и ценой привлечения, список «взять отзыв»
 * после выдачи и спящие клиенты для реактивации.
 *
 * Рендерится вкладкой внутри «Финансов» — свой пункт меню у раздела больше
 * не нужен.
 */
import clsx from "clsx";
import { useState } from "react";
import { DealDetails } from "../components/DealDetails";
import { Modal } from "../components/Modal";
import { PeriodFilter, usePeriodFilter } from "../components/PeriodFilter";
import { Loading, PageHeader, SourceTag } from "../components/ui";
import { date, money, num } from "../lib/format";
import {
  useDormantClients,
  usePromotionReviews,
  usePromotionSources,
} from "../lib/queries";

const DORMANT_OPTIONS = [30, 60, 90, 180];

export function PromotionPage() {
  const filter = usePeriodFilter("all");
  const sources = usePromotionSources(filter.period);
  const reviews = usePromotionReviews(filter.period);
  const [dormantDays, setDormantDays] = useState(60);
  const dormant = useDormantClients(dormantDays);
  const [openDeal, setOpenDeal] = useState<string | null>(null);

  if (sources.isLoading) return <Loading />;
  const rows = sources.data?.rows ?? [];
  const totals = sources.data?.totals;
  const maxRevenue = Math.max(...rows.map((s) => s.revenue), 1);
  const dash = (v: number | null) =>
    v === null ? <span className="text-ink-900/25">—</span> : money(v);

  return (
    <div>
      <PageHeader
        title="Маркетинг"
        subtitle="Отдача источников, расходы по каналам, отзывы и возврат клиентов"
        actions={<PeriodFilter state={filter} />}
      />

      {/* Эффективность источников: заявки, деньги и цена привлечения */}
      <div className="card p-5">
        <h2 className="mb-1 text-lg font-semibold">Отдача источников</h2>
        <p className="mb-4 text-xs text-ink-900/45">
          Расход берётся из «Учёта расходов» по привязке траты к источнику.
          Стоимость лида = расход / заявки, стоимость клиента = расход /
          успешные заказы.
        </p>
        {rows.length === 0 ? (
          <p className="text-sm text-ink-900/40">Нет заказов за период.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                  <th className="py-2">Источник</th>
                  <th className="py-2 text-right">Лиды</th>
                  <th className="py-2 text-right">Успех</th>
                  <th className="py-2 text-right">Конверсия</th>
                  <th className="py-2 text-right">Расход</th>
                  <th className="py-2 text-right">Цена лида</th>
                  <th className="py-2 text-right">Цена клиента</th>
                  <th className="py-2 text-right">Ср. чек</th>
                  <th className="w-1/5 py-2 pl-6 text-right">Выручка</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr
                    key={s.name}
                    className="border-b border-sand-100 last:border-0"
                  >
                    <td className="py-2.5">
                      <SourceTag name={s.name} color={s.color} />
                    </td>
                    <td className="py-2.5 text-right">{num(s.leads)}</td>
                    <td className="py-2.5 text-right">{num(s.won)}</td>
                    <td className="py-2.5 text-right">
                      <span
                        className={clsx(
                          "rounded-md px-1.5 py-0.5 text-xs font-semibold",
                          s.conversion >= 50
                            ? "bg-emerald-100 text-emerald-700"
                            : s.conversion > 0
                              ? "bg-accent-400/20 text-accent-600"
                              : "bg-sand-100 text-ink-900/40",
                        )}
                      >
                        {s.conversion}%
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {s.cost > 0 ? (
                        money(s.cost)
                      ) : (
                        <span className="text-ink-900/25">—</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">{dash(s.cpl)}</td>
                    <td className="py-2.5 text-right">{dash(s.cac)}</td>
                    <td className="py-2.5 text-right">{money(s.avgCheck)}</td>
                    <td className="py-2.5 pl-6">
                      <div className="flex items-center justify-end gap-3">
                        <div className="h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-sand-100">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.round((s.revenue / maxRevenue) * 100)}%`,
                              backgroundColor: s.color || "#3d47f0",
                            }}
                          />
                        </div>
                        <span className="w-24 text-right font-semibold">
                          {money(s.revenue)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              {totals && (
                <tfoot>
                  <tr className="border-t-2 border-sand-200 font-semibold">
                    <td className="py-2.5">
                      Итого
                      {totals.romi !== null && (
                        <span className="ml-2 text-xs font-medium text-ink-900/45">
                          ROMI ×{totals.romi}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">{num(totals.leads)}</td>
                    <td className="py-2.5 text-right">{num(totals.won)}</td>
                    <td className="py-2.5 text-right">{totals.conversion}%</td>
                    <td className="py-2.5 text-right">{money(totals.cost)}</td>
                    <td className="py-2.5 text-right">{dash(totals.cpl)}</td>
                    <td className="py-2.5 text-right">{dash(totals.cac)}</td>
                    <td className="py-2.5 text-right">
                      {money(totals.avgCheck)}
                    </td>
                    <td className="py-2.5 pl-6 text-right">
                      {money(totals.revenue)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        {/* Взять отзыв */}
        <div className="card p-5">
          <h2 className="mb-1 text-lg font-semibold">
            Взять отзыв
            {!!(reviews.data ?? []).length && (
              <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-600">
                {(reviews.data ?? []).length}
              </span>
            )}
          </h2>
          <p className="mb-3 text-xs text-ink-900/40">
            выданные заказы с пометкой «взять отзыв» — позвоните и попросите
            оценку на Яндекс.Картах
          </p>
          <div className="space-y-1">
            {(reviews.data ?? []).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setOpenDeal(r.id)}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-sand-50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {r.client?.name ?? "—"}
                    {r.client?.phone && (
                      <span className="ml-2 text-ink-900/45">
                        {r.client.phone}
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-ink-900/40">
                    №{r.number} · {r.itemName || r.title}
                    {r.closedAt ? ` · выдан ${date(r.closedAt)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-brand-600">
                  {money(r.amount)}
                </span>
              </button>
            ))}
            {!reviews.isLoading && (reviews.data ?? []).length === 0 && (
              <p className="py-4 text-sm text-ink-900/40">
                Пока пусто — отмечайте «взять отзыв» в заказе, и после выдачи
                клиент появится здесь.
              </p>
            )}
          </div>
        </div>

        {/* Спящие клиенты */}
        <div className="card p-5">
          <div className="mb-1 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              Спящие клиенты
              {!!(dormant.data?.rows ?? []).length && (
                <span className="ml-2 rounded-full bg-accent-400/20 px-2 py-0.5 text-xs font-semibold text-accent-600">
                  {(dormant.data?.rows ?? []).length}
                </span>
              )}
            </h2>
            <div className="flex rounded-lg border border-sand-200 p-0.5">
              {DORMANT_OPTIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDormantDays(d)}
                  className={clsx(
                    "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                    dormantDays === d
                      ? "bg-brand-500 text-white"
                      : "text-ink-900/50 hover:bg-sand-100",
                  )}
                >
                  {d} дн
                </button>
              ))}
            </div>
          </div>
          <p className="mb-3 text-xs text-ink-900/40">
            не обращались дольше {dormantDays} дней — база для рассылки и
            повторных продаж, ценные первыми
          </p>
          <div className="space-y-1">
            {(dormant.data?.rows ?? []).map((r) => (
              <div
                key={r.clientId}
                className="flex items-center justify-between gap-3 rounded-lg px-2 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {r.name}
                    {r.phone && (
                      <span className="ml-2 text-ink-900/45">{r.phone}</span>
                    )}
                  </span>
                  <span className="block text-xs text-ink-900/40">
                    {r.dealsCount} заказов
                    {r.lastDealAt ? ` · последний ${date(r.lastDealAt)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold">
                  {money(r.totalSpent)}
                </span>
              </div>
            ))}
            {!dormant.isLoading && (dormant.data?.rows ?? []).length === 0 && (
              <p className="py-4 text-sm text-ink-900/40">
                Спящих нет — все клиенты обращались недавно 🎉
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Идеи с эскиза — в обсуждении */}
      <div className="card mt-6 p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">В обсуждении</h2>
          <p className="text-xs text-ink-900/35">
            идеи с эскиза — согласуем механику и включим
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-dashed border-sand-300 px-4 py-3 opacity-60">
            <p className="text-sm font-medium">Баллы лояльности</p>
            <p className="mt-1 text-xs text-ink-900/40">
              начисление за заказы и списание при оплате — нужна механика
              (сколько начислять, срок сгорания)
            </p>
          </div>
          <div className="rounded-xl border border-dashed border-sand-300 px-4 py-3 opacity-60">
            <p className="text-sm font-medium">Кросс-маркетинг</p>
            <p className="mt-1 text-xs text-ink-900/40">
              обмен клиентами с партнёрами (ателье, обувные магазины) —
              промокоды и отслеживание источника
            </p>
          </div>
        </div>
      </div>

      {openDeal && (
        <Modal
          open
          onClose={() => setOpenDeal(null)}
          title="Сделка"
          size="wide"
        >
          <DealDetails dealId={openDeal} onClose={() => setOpenDeal(null)} />
        </Modal>
      )}
    </div>
  );
}
