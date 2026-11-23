/**
 * Дашборд по эскизу заказчика (data/доработка 1/CRM и воронка.jpg):
 * фильтр периода (сегодня…всё время + произвольный), плитки метрик
 * (сумма заказов, выручка, прибыль, конверсия, ср. чек, клиенты, задачи,
 * оплаты), строка воронки по этапам, динамика выручки, источники клиентов,
 * топ услуг и сервисные метрики (отзывы, время ответа, лояльность, NPS).
 * Блок «Жалобы» появляется, только когда включён одноимённый модуль
 * доработки 7: без него метрики нет, а не «ноль жалоб».
 */
import { isMaster } from "@crmbase/shared";
import { Navigate } from "@tanstack/react-router";
import clsx from "clsx";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PeriodFilter, usePeriodFilter } from "../components/PeriodFilter";
import { Loading, PageHeader, SourceTag, StatCard } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  date,
  dayLabel,
  fmtMinutes,
  money,
  monthLabel,
  num,
} from "../lib/format";
import {
  useBySource,
  useFunnelStats,
  useMarketing,
  usePipelines,
  useRevenueByMonth,
  useSummary,
  useTasks,
  useTopProducts,
  useUpdateTask,
} from "../lib/queries";

const BRAND = "#3d47f0";

export function DashboardPage() {
  const { user } = useAuth();
  // Аналитика доступна с роли MANAGER — сотрудника ведём сразу в задачи
  if (user?.role === "EMPLOYEE") return <Navigate to="/tasks" replace />;
  // Мастерам цеха и технологу открыт только «Цех» — туда и отправляем со старта
  if (isMaster(user?.role))
    return <Navigate to="/workshop" search={{ open: undefined }} replace />;
  // Курьеру (доработка 7) открыт только маршрут на день
  if (user?.role === "COURIER")
    return <Navigate to="/delivery" search={{ date: undefined }} replace />;
  return <DashboardContent />;
}

function DashboardContent() {
  const filter = usePeriodFilter("month");
  const { period, granularity } = filter;

  const summary = useSummary(period);
  const marketing = useMarketing(period);
  const revenue = useRevenueByMonth(period, granularity);
  const bySource = useBySource(period);
  const topProducts = useTopProducts(period);
  const tasks = useTasks({ done: "false" });
  const updateTask = useUpdateTask();

  const pipelines = usePipelines();
  const pipeline =
    pipelines.data?.find((p) => p.isDefault) ?? pipelines.data?.[0];
  const funnel = useFunnelStats(pipeline?.id, period);

  if (summary.isLoading) return <Loading />;
  const s = summary.data;
  const m = marketing.data;
  const tickLabel = granularity === "day" ? dayLabel : monthLabel;
  const sourceTotal = (bySource.data ?? []).reduce(
    (acc, r) => acc + r.revenue,
    0,
  );

  return (
    <div>
      <PageHeader
        title="Дашборд"
        subtitle="Ключевые показатели Ти-О-Ту"
        actions={<PeriodFilter state={filter} />}
      />

      {/* Воронка за период — счётчики по этапам */}
      {(funnel.data ?? []).length > 0 && (
        // Все этапы помещаются в одну строку: равные доли грида вместо
        // горизонтальной прокрутки, подписи сжимаются вместе с колонкой.
        <div
          className="mb-4 grid gap-2"
          style={{
            gridTemplateColumns: `repeat(${(funnel.data ?? []).length}, minmax(0, 1fr))`,
          }}
        >
          {(funnel.data ?? []).map((st) => (
            <div
              key={st.stageId}
              title={`${st.name} · ${num(st.count)} · ${money(st.amount)}`}
              className={clsx(
                "min-w-0 rounded-xl border px-3 py-2",
                st.kind === "WON"
                  ? "border-emerald-200 bg-emerald-50/60"
                  : st.kind === "LOST"
                    ? "border-rose-200 bg-rose-50/60"
                    : "border-sand-200 bg-white",
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: st.color || BRAND }}
                />
                <span className="truncate text-xs text-ink-900/60">
                  {st.name}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-display text-sm font-semibold">
                  {num(st.count)}
                </span>
                <span className="truncate text-[11px] text-ink-900/35">
                  {money(st.amount)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Верхняя строка: деньги и эффективность */}
      <details className="mb-4 rounded-xl border border-sand-200 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium">
          Как считаются показатели
        </summary>
        <div className="mt-3 space-y-2 text-ink-900/70">
          <p>
            Выручка — сумма заказов, принятых в работу за выбранный период.
            Отказы исключены. Дата создания заказа может быть раньше периода.
          </p>
          <p>
            Сумма заявок — заказы, достигшие оценки работ за выбранный период.
            Для старых карточек без даты оценки используется дата создания. До
            оценки обращение не входит в сумму заявок.
          </p>
          <p>
            Выручка может превышать сумму заявок: в работу могли принять заказы
            прошлых периодов.
          </p>
          <p>
            Прибыль — выручка минус расчёты с цехом и расходы выбранных месяцев.
            Средний чек — выручка, делённая на число принятых заказов.
          </p>
          <p>
            Конверсия — доля успехов среди успехов и отказов. Упущенная выручка
            — сумма отказов по дате закрытия.
          </p>
          <p>
            Колонки воронки показывают текущий этап заказов, созданных в
            выбранном периоде. Клиенты — вся база и новые за период.
          </p>
          <p>
            Время ответа — среднее время между входящим сообщением и ответом в
            рабочие часы 10:00–20:00 по Москве.
          </p>
        </div>
      </details>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Выручка"
          value={money(s?.wonAmount ?? 0)}
          hint={`${num(s?.wonCount ?? 0)} принято в работу за период`}
          accent="emerald"
        />
        {/* Прибыль = выручка минус все статьи расходов и расчёты с цехом.
            Подпись перечисляет вычтенное: расходы помесячные, и по короткому
            фильтру (день, неделя) вычитается месяц целиком */}
        <StatCard
          label="Прибыль"
          value={money(s?.profit ?? 0)}
          hint={
            (s?.expensesSum ?? 0) + (s?.wonContractorSum ?? 0) > 0
              ? `минус расходы ${money(s?.expensesSum ?? 0)} и цех ${money(s?.wonContractorSum ?? 0)}`
              : "расходы за период не внесены"
          }
          accent="amber"
        />
        <StatCard
          label="Конверсия"
          value={`${s?.conversion ?? 0}%`}
          hint={`${num(s?.dealsWon ?? 0)} успех · ${num(s?.dealsLost ?? 0)} отказ`}
          accent={
            ((s?.conversion ?? 0) >= 50 ? "emerald" : "rose") as
              | "emerald"
              | "rose"
          }
        />
        <StatCard
          label="Средний чек"
          value={money(s?.avgCheck ?? 0)}
          hint="по заказам, принятым в работу за период"
        />
      </div>

      {/* Вторая строка: объём, потери и база */}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Заявки учитываются с первого достижения оценки работ. */}
        <StatCard
          label="Сумма заявок"
          value={money(s?.leadsAmount ?? 0)}
          hint={`с этапа «Оценка работ» · ${num(s?.leadsCount ?? 0)} заказов`}
        />
        <StatCard
          label="Упущенная выручка"
          value={money(s?.lostAmount ?? 0)}
          hint={`${num(s?.lostCount ?? 0)} отказов за период`}
          accent="rose"
        />
        <StatCard
          label="Клиенты"
          value={num(s?.clientsTotal ?? 0)}
          hint={`+${num(s?.newClients ?? 0)} новых за период`}
          accent="emerald"
        />
        <StatCard
          label="Время ответа"
          value={s?.avgResponseMin ? fmtMinutes(s.avgResponseMin) : "—"}
          hint={
            s?.avgResponseMin
              ? `по ${num(s.responseSamples ?? 0)} диалогам`
              : "нет данных по диалогам"
          }
          accent="brand"
        />
      </div>

      {/* Жалобы (доработка 7, п. 8). Блока нет, пока модуль выключен: пустая
          плитка «0 жалоб» выглядела бы как показатель качества, хотя на деле
          означала бы только, что учёт не ведётся. */}
      {s?.complaints && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Жалобы"
            value={num(s.complaints.total)}
            hint={
              s.complaints.rate === null
                ? "за период"
                : `${s.complaints.rate}% от заказов периода`
            }
            accent={s.complaints.total > 0 ? "rose" : "emerald"}
          />
          <StatCard
            label="Открытых претензий"
            value={num(s.complaints.open)}
            hint={s.complaints.open > 0 ? "ждут разбора" : "все разобраны"}
            accent={s.complaints.open > 0 ? "amber" : "emerald"}
          />
          <StatCard
            label="Срок решения"
            value={
              s.complaints.avgResolveHours === null
                ? "—"
                : fmtMinutes(s.complaints.avgResolveHours * 60)
            }
            hint="в среднем по закрытым"
          />
          <StatCard
            label="Компенсации"
            value={money(s.complaints.compensation)}
            hint="выплачено клиентам за период"
            accent="rose"
          />
        </div>
      )}

      {/* Заявки за период — сколько сделок и на какие суммы (п.5) */}
      <div className="card mt-6 p-5">
        <h2 className="text-lg font-semibold">Заявки за период</h2>
        {s?.assessmentConfigured === false && (
          <p role="status" className="mt-2 text-sm text-amber-800">
            Этап оценки не найден. Выберите этап оценки в настройках заботы о
            клиенте.
          </p>
        )}
        <p className="mt-0.5 text-sm text-ink-900/40">
          Заявки с оценки работ. Маржинальная прибыль: выручка минус затраты
          цехов.{" "}
          {s?.requests?.legacyCount
            ? `Без исторической даты оценки: ${s.requests.legacyCount}. Для них период задан датой создания.`
            : ""}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">
              Заявки / маржинальная прибыль
            </p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {num(s?.leadsCount ?? 0)} / {money(s?.marginalProfit ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              {money(s?.leadsAmount ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Выиграно</p>
            <p className="mt-1 font-display text-2xl font-semibold text-emerald-600">
              {num(s?.requests?.WON.count ?? 0)}
            </p>
            {/* Сумма — это выручка с приёмки, а не сумма выигранных сделок:
                подписываем явно, иначе читается как противоречие счётчику */}
            <p className="text-xs text-ink-900/40">
              сумма {money(s?.requests?.WON.amount ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Проиграно</p>
            <p className="mt-1 font-display text-2xl font-semibold text-rose-600">
              {num(s?.requests?.LOST.count ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              упущено {money(s?.requests?.LOST.amount ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">В работе</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {num(s?.requests?.OPEN.count ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              прошли оценку и не закрыты
            </p>
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        {/* Динамика выручки */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Динамика выручки</h2>
          {revenue.isLoading ? (
            <Loading />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={revenue.data ?? []}>
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={BRAND} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={BRAND} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e8f0" />
                <XAxis
                  dataKey="month"
                  tickFormatter={tickLabel}
                  tick={{ fontSize: 12 }}
                />
                <YAxis
                  tickFormatter={(v: number) => num(v)}
                  tick={{ fontSize: 12 }}
                  width={70}
                />
                <Tooltip
                  formatter={(v: number) => money(v)}
                  labelFormatter={tickLabel}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="Выручка"
                  stroke={BRAND}
                  strokeWidth={2}
                  fill="url(#rev)"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Источники клиентов */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Источники клиентов</h2>
          <div className="space-y-3">
            {(bySource.data ?? []).map((sRow) => {
              const share = sourceTotal
                ? Math.round((sRow.revenue / sourceTotal) * 100)
                : 0;
              return (
                <div key={sRow.name}>
                  <div className="mb-1 flex items-center justify-between">
                    <SourceTag name={sRow.name} color={sRow.color} />
                    <p className="text-sm">
                      <span className="font-semibold">
                        {money(sRow.revenue)}
                      </span>{" "}
                      <span className="text-ink-900/40">
                        · {sRow.count} заказов · {share}%
                      </span>
                    </p>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-sand-100">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${share}%`,
                        backgroundColor: sRow.color || BRAND,
                      }}
                    />
                  </div>
                </div>
              );
            })}
            {!bySource.isLoading && (bySource.data ?? []).length === 0 && (
              <p className="text-sm text-ink-900/40">
                Пока нет выигранных сделок с источниками.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="mt-6">
        {/* Топ услуг */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Топ услуг</h2>
          <div className="space-y-1">
            {(topProducts.data ?? []).slice(0, 7).map((p, i) => (
              <div
                key={p.name}
                className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-sand-50"
              >
                <p className="min-w-0 truncate">
                  <span className="mr-2 font-display text-xs font-semibold text-ink-900/30">
                    {i + 1}
                  </span>
                  {p.name}
                </p>
                <p className="ml-3 shrink-0 text-right">
                  <span className="font-semibold">{money(p.revenue)}</span>{" "}
                  <span className="text-xs text-ink-900/40">
                    · {num(p.quantity)}
                    {p.unit ? ` ${p.unit}` : ""}
                  </span>
                </p>
              </div>
            ))}
            {!topProducts.isLoading &&
              (topProducts.data ?? []).length === 0 && (
                <p className="text-sm text-ink-900/40">Нет данных за период.</p>
              )}
          </div>
        </div>
      </div>

      {/* Сервисные метрики: отзывы, коллаборации, лояльность, NPS */}
      <div className="card mt-6 p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Клиенты и лояльность</h2>
          <p className="text-xs text-ink-900/35">
            NPS считается по последним оценкам клиентов
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Отзывы</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {num(s?.askReviewCount ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              выданных заказов с пометкой
            </p>
          </div>

          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Коллаборации</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {num(s?.collabsActive ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">активных партнёров</p>
          </div>

          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Лояльность (по сумме)</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {money(s?.loyaltyBalance ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              бонусов на счетах клиентов
            </p>
          </div>

          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">
              Лояльность (по количеству)
            </p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {num(s?.loyaltyMembers ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              {s?.npsScore === null || s?.npsScore === undefined
                ? "участников · NPS пока нет оценок"
                : `участников · NPS ${s.npsScore > 0 ? "+" : ""}${s.npsScore}% по ${num(s.npsAnswers ?? 0)} ответам`}
            </p>
          </div>
        </div>
      </div>

      {/* Реклама и окупаемость: расходы, цена лида/клиента, ROMI */}
      <div className="card mt-6 p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Реклама и окупаемость</h2>
          <p className="text-xs text-ink-900/35">
            расходы вносятся в «Финансах» и хранятся помесячно
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Расходы на рекламу</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {money(m?.adSpend ?? 0)}
            </p>
            <p className="text-xs text-ink-900/40">
              {m?.adSpend
                ? `привязано к каналам ${money(m.attributedSpend)}`
                : "маркетинговых расходов за период нет"}
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Стоимость лида</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {m?.cpl != null ? money(m.cpl) : "—"}
            </p>
            <p className="text-xs text-ink-900/40">
              реклама / {num(m?.leads ?? 0)} заявок
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">Стоимость клиента</p>
            <p className="mt-1 font-display text-2xl font-semibold">
              {m?.cac != null ? money(m.cac) : "—"}
            </p>
            <p className="text-xs text-ink-900/40">
              реклама / {num(m?.newClients ?? 0)} новых клиентов
            </p>
          </div>
          <div className="rounded-xl border border-sand-200 px-4 py-3">
            <p className="text-sm text-ink-900/55">ROMI (общий)</p>
            <p
              className={clsx(
                "mt-1 font-display text-2xl font-semibold",
                m?.romi != null &&
                  (m.romi >= 1 ? "text-emerald-600" : "text-rose-600"),
              )}
            >
              {m?.romi != null ? `×${m.romi}` : "—"}
            </p>
            <p className="text-xs text-ink-900/40">
              выручка {money(m?.revenue ?? 0)} / реклама
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
