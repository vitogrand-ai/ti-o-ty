/**
 * Финансы (только ADMIN/DIRECTOR): поступления и разбивка по методам оплаты,
 * расходы на цех, прибыль, дебиторка (должники), журнал оплат, учёт расходов
 * и «Крупнейшие статьи расходов».
 *
 * Здесь же живут вкладки «Отчёты» и «Маркетинг» (доработка 6, п. 9): владелец
 * просил не разносить по трём пунктам меню то, на что смотрят подряд.
 * Период — тот же фильтр, что на дашборде.
 */
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHOD_LABELS,
  SETTING_KEYS,
  canAccess,
} from "@crmbase/shared";
import { Link, useRouterState } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { Modal } from "../components/Modal";
import { PeriodFilter, usePeriodFilter } from "../components/PeriodFilter";
import { DealDetails } from "../components/DealDetails";
import {
  Loading,
  PageHeader,
  SourceTag,
  StageBadge,
  StatCard,
} from "../components/ui";
import { exportXlsx } from "../lib/excel";
import { dateTime, money, monthLabel, num, toDateInput } from "../lib/format";
import { useAuth } from "../lib/auth";
import {
  useDeleteExpense,
  useExpenses,
  useExpensesByCategory,
  useFinancePayments,
  useFinanceSummary,
  useSaveExpense,
  useSaveSetting,
  useSettings,
  useSources,
} from "../lib/queries";
import { PromotionPage } from "./PromotionPage";
import { ReportsPage } from "./ReportsPage";

const BRAND = "#3d47f0";

// ─────────────────── Вкладки раздела ───────────────────

type TabKey = "finance" | "reports" | "marketing";

const TABS: { key: TabKey; label: string; section: string; to: string }[] = [
  { key: "finance", label: "Финансы", section: "finance", to: "/finance" },
  { key: "reports", label: "Отчёты", section: "reports", to: "/reports" },
  {
    key: "marketing",
    label: "Маркетинг",
    section: "promotion",
    to: "/promotion",
  },
];

/**
 * Общая оболочка: панель вкладок и активный раздел под ней. Вкладки
 * фильтруются по ролям — менеджеру «Финансы» по-прежнему закрыты, у него
 * остаются «Отчёты» и «Маркетинг».
 */
function FinanceShell({ tab }: { tab: TabKey }) {
  const { user } = useAuth();
  const search = useRouterState({ select: (s) => s.location.search }) as {
    tab?: string;
  };
  const allowed = TABS.filter((t) => canAccess(t.section, user?.role));
  const wanted = (search?.tab as TabKey | undefined) ?? tab;
  const active = allowed.some((t) => t.key === wanted)
    ? wanted
    : (allowed[0]?.key ?? "reports");

  return (
    <div>
      {allowed.length > 1 && (
        <div className="mb-5 flex flex-wrap gap-1 rounded-xl bg-sand-100 p-1">
          {allowed.map((t) => (
            <Link
              key={t.key}
              to={t.to}
              className={clsx(
                "rounded-lg px-4 py-2 text-sm font-semibold transition-colors",
                active === t.key
                  ? "bg-white text-ink-900 shadow-sm"
                  : "text-ink-900/50 hover:text-ink-900/80",
              )}
            >
              {t.label}
            </Link>
          ))}
        </div>
      )}
      {active === "finance" && <FinanceTab />}
      {active === "reports" && <ReportsPage />}
      {active === "marketing" && <PromotionPage />}
    </div>
  );
}

export function FinancePage() {
  return <FinanceShell tab="finance" />;
}

/** Тот же экран, открытый на «Отчётах» (адрес /reports). */
export function ReportsRoute() {
  return <FinanceShell tab="reports" />;
}

/** Тот же экран, открытый на «Маркетинге» (старый адрес /promotion). */
export function MarketingRoute() {
  return <FinanceShell tab="marketing" />;
}

function FinanceTab() {
  const filter = usePeriodFilter("month");
  const summary = useFinanceSummary(filter.period);
  const payments = useFinancePayments(filter.period);
  const [openDeal, setOpenDeal] = useState<string | null>(null);

  if (summary.isLoading) return <Loading />;
  const s = summary.data;

  const exportExcel = () =>
    exportXlsx("финансы", [
      {
        name: "Должники",
        rows: (s?.debtors ?? []).map((d) => ({
          "№": d.number,
          Заказ: d.title,
          Клиент: d.client?.name ?? "",
          Телефон: d.client?.phone ?? "",
          Этап: d.stage.name,
          "Сумма, ₽": d.amount,
          "Оплачено, ₽": d.paid,
          "Остаток, ₽": d.remaining,
        })),
      },
      {
        name: "Оплаты",
        rows: (payments.data ?? []).map((p) => ({
          Дата: dateTime(p.paidAt),
          "№ заказа": p.deal.number,
          Заказ: p.deal.title,
          Клиент: p.deal.clientName,
          Метод: PAYMENT_METHOD_LABELS[p.method] ?? p.method,
          Комментарий: p.note ?? "",
          "Сумма, ₽": p.amount,
        })),
      },
    ]);

  return (
    <div>
      <PageHeader
        title="Финансы"
        subtitle="Оплаты, расходы на цех, прибыль и должники"
        actions={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={!s}
              onClick={exportExcel}
            >
              ⬇ Excel
            </button>
            <PeriodFilter state={filter} />
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Поступило оплат"
          value={money(s?.paymentsSum ?? 0)}
          hint={`${num(s?.paymentsCount ?? 0)} платежей за период`}
        />
        <StatCard
          label="Расходы"
          value={money((s?.expensesSum ?? 0) + (s?.contractorSum ?? 0))}
          hint={`статьи ${money(s?.expensesSum ?? 0)} · цех ${money(s?.contractorSum ?? 0)}`}
          accent="amber"
        />
        <StatCard
          label="Прибыль"
          value={money(s?.profit ?? 0)}
          hint={`выручка ${money(s?.wonAmount ?? 0)} − все расходы`}
          accent="emerald"
        />
        <StatCard
          label="Дебиторка"
          value={money(s?.receivableSum ?? 0)}
          hint={`${num(s?.receivableCount ?? 0)} заказов с долгом`}
          accent={s?.receivableSum ? "rose" : "brand"}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_2fr]">
        {/* Методы оплаты */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">Оплаты по методам</h2>
          <div className="space-y-3">
            {(s?.byMethod ?? []).map((m) => {
              const share = s?.paymentsSum
                ? Math.round((m.sum / s.paymentsSum) * 100)
                : 0;
              return (
                <div key={m.method}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="text-ink-900/60">
                      {PAYMENT_METHOD_LABELS[m.method] ?? m.method}
                    </span>
                    <span>
                      <span className="font-semibold">{money(m.sum)}</span>{" "}
                      <span className="text-ink-900/40">
                        · {num(m.count)} · {share}%
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-sand-100">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${share}%`, backgroundColor: BRAND }}
                    />
                  </div>
                </div>
              );
            })}
            {(s?.byMethod ?? []).length === 0 && (
              <p className="text-sm text-ink-900/40">Оплат за период нет.</p>
            )}
          </div>
        </div>

        {/* Должники */}
        <div className="card p-5">
          <h2 className="mb-4 text-lg font-semibold">
            Должники
            {!!s?.receivableCount && (
              <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-600">
                {money(s.receivableSum)}
              </span>
            )}
          </h2>
          {(s?.debtors ?? []).length === 0 ? (
            <p className="text-sm text-ink-900/40">
              Долгов нет — все заказы оплачены 🎉
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                    <th className="py-2">Заказ</th>
                    <th className="py-2">Клиент</th>
                    <th className="py-2">Этап</th>
                    <th className="py-2 text-right">Сумма</th>
                    <th className="py-2 text-right">Оплачено</th>
                    <th className="py-2 text-right">Остаток</th>
                  </tr>
                </thead>
                <tbody>
                  {(s?.debtors ?? []).map((d) => (
                    <tr
                      key={d.dealId}
                      className="cursor-pointer border-b border-sand-100 transition-colors last:border-0 hover:bg-sand-50"
                      onClick={() => setOpenDeal(d.dealId)}
                    >
                      <td className="py-2">
                        <span className="mr-1 font-mono text-xs text-ink-900/35">
                          №{d.number}
                        </span>
                        {d.title}
                      </td>
                      <td className="py-2">{d.client?.name ?? "—"}</td>
                      <td className="py-2">
                        <StageBadge
                          name={d.stage.name}
                          kind={d.stage.kind}
                          color={d.stage.color}
                        />
                      </td>
                      <td className="py-2 text-right">{money(d.amount)}</td>
                      <td className="py-2 text-right">{money(d.paid)}</td>
                      <td className="py-2 text-right font-semibold text-rose-600">
                        {money(d.remaining)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Журнал оплат */}
      <div className="card mt-6 p-5">
        <h2 className="mb-4 text-lg font-semibold">Последние оплаты</h2>
        {payments.isLoading ? (
          <Loading />
        ) : (payments.data ?? []).length === 0 ? (
          <p className="text-sm text-ink-900/40">Оплат за период нет.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                  <th className="py-2">Дата</th>
                  <th className="py-2">Заказ</th>
                  <th className="py-2">Клиент</th>
                  <th className="py-2">Метод</th>
                  <th className="py-2">Комментарий</th>
                  <th className="py-2 text-right">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {(payments.data ?? []).map((p) => (
                  <tr
                    key={p.id}
                    className="cursor-pointer border-b border-sand-100 transition-colors last:border-0 hover:bg-sand-50"
                    onClick={() => setOpenDeal(p.deal.id)}
                  >
                    <td className="py-2 whitespace-nowrap">
                      {dateTime(p.paidAt)}
                    </td>
                    <td className="py-2">
                      <span className="mr-1 font-mono text-xs text-ink-900/35">
                        №{p.deal.number}
                      </span>
                      {p.deal.title}
                    </td>
                    <td className="py-2">{p.deal.clientName}</td>
                    <td className="py-2">
                      {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                    </td>
                    <td className="py-2 text-ink-900/50">{p.note ?? ""}</td>
                    <td className="py-2 text-right font-semibold">
                      {money(p.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Учёт расходов и крупнейшие статьи — как в VIVA RENT */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        <ExpensesCard filterPeriod={filter.period} />
        <TopExpensesCard filterPeriod={filter.period} />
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

// ───────────────────────── Учёт расходов ─────────────────────────

/**
 * Помесячный учёт расходов: статья + сумма, для рекламных трат — привязка
 * к источнику привлечения (по ней на дашборде считаются ROMI и цены
 * привлечения по каналам). Показывает расходы за выбранный период.
 */
/**
 * Крупнейшие статьи расходов (доработка 6, п. 8) — блок как в VIVA RENT:
 * куда за период ушли деньги, от большего к меньшему. Полосой показываем
 * долю статьи в общем расходе — так «съевшая» бюджет строка видна сразу.
 */
function TopExpensesCard({
  filterPeriod,
}: {
  filterPeriod: { from?: string; to?: string };
}) {
  const report = useExpensesByCategory(filterPeriod);
  const rows = report.data?.rows ?? [];
  const max = Math.max(...rows.map((r) => r.amount), 1);

  return (
    <div className="card p-5">
      <h2 className="text-lg font-semibold">Крупнейшие статьи расходов</h2>
      <p className="mb-4 text-xs text-ink-900/45">
        {rows.length > 0
          ? `Всего за период: ${money(report.data?.total ?? 0)}`
          : "Расходы за период не вносили"}
      </p>
      <div className="space-y-3">
        {rows.slice(0, 15).map((r) => (
          <div key={r.category}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-ink-900/70">
                {r.category}
              </span>
              <span className="shrink-0 font-semibold">{money(r.amount)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-sand-100">
              <div
                className="h-full rounded-full bg-accent-400"
                style={{ width: `${Math.round((r.amount / max) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExpensesCard({
  filterPeriod,
}: {
  filterPeriod: { from?: string; to?: string };
}) {
  const expenses = useExpenses(filterPeriod);
  const sources = useSources();
  const save = useSaveExpense();
  const remove = useDeleteExpense();
  // Справочник статей: список владельца по умолчанию, дальше правится руками
  const settings = useSettings();
  const saveSetting = useSaveSetting();
  const presets = (settings.data?.[SETTING_KEYS.expenseCategories] as
    | string[]
    | undefined) ?? [...EXPENSE_CATEGORIES];

  const [period, setPeriod] = useState(() =>
    toDateInput(new Date()).slice(0, 7),
  );
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [editList, setEditList] = useState(false);
  const [newPreset, setNewPreset] = useState("");

  const savePresets = (list: string[]) =>
    saveSetting.mutate({ key: SETTING_KEYS.expenseCategories, value: list });

  const rows = expenses.data ?? [];
  const total = rows.reduce((acc, e) => acc + e.amount, 0);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!category.trim() || !amount) return;
    save.mutate(
      { period, category: category.trim(), amount: Number(amount), sourceId },
      {
        onSuccess: () => {
          setCategory("");
          setAmount("");
          setSourceId("");
        },
      },
    );
  };

  return (
    <div className="card mt-6 p-5">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">Учёт расходов</h2>
        {rows.length > 0 && (
          <p className="text-sm">
            <span className="text-ink-900/40">за период: </span>
            <span className="font-semibold">{money(total)}</span>
          </p>
        )}
      </div>
      <p className="mb-3 text-xs text-ink-900/45">
        Рекламную трату привязывайте к источнику — тогда в «Маркетинге»
        считаются стоимость лида, клиента и ROMI. Расходы хранятся помесячно.
      </p>

      {/* Статьи одним кликом: список правится здесь же и хранится в настройках */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {presets.map((p) => (
          <span
            key={p}
            className="inline-flex items-center gap-1 rounded-lg bg-sand-100 pl-2.5 text-xs"
          >
            <button
              type="button"
              className="py-1.5 font-medium text-ink-900/70 transition-colors hover:text-brand-600"
              onClick={() => setCategory(p)}
            >
              {p}
            </button>
            {editList && (
              <button
                type="button"
                aria-label={`Убрать статью ${p}`}
                className="pr-2 text-ink-900/30 transition-colors hover:text-rose-600"
                onClick={() => savePresets(presets.filter((x) => x !== p))}
              >
                ✕
              </button>
            )}
            {!editList && <span className="pr-2" />}
          </span>
        ))}
        <button
          type="button"
          className="rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 transition-colors hover:bg-brand-50"
          onClick={() => setEditList((v) => !v)}
        >
          {editList ? "Готово" : "Изменить список"}
        </button>
      </div>

      {editList && (
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <input
            className="input w-64"
            placeholder="Новая статья: Упаковочные материалы"
            value={newPreset}
            onChange={(e) => setNewPreset(e.target.value)}
          />
          <button
            type="button"
            className="btn-outline"
            disabled={newPreset.trim().length < 2}
            onClick={() => {
              const v = newPreset.trim();
              if (v.length < 2 || presets.includes(v)) return;
              savePresets([...presets, v]);
              setNewPreset("");
            }}
          >
            + Добавить статью
          </button>
        </div>
      )}

      <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-2">
        <label className="text-xs text-ink-900/50">
          Месяц
          <input
            type="month"
            className="input mt-1 block w-40"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            required
          />
        </label>
        <label className="text-xs text-ink-900/50">
          Статья
          <input
            className="input mt-1 block w-48"
            placeholder="Реклама ВК, аренда…"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            required
          />
        </label>
        <label className="text-xs text-ink-900/50">
          Сумма, ₽
          <input
            type="number"
            min="0.01"
            step="0.01"
            className="input mt-1 block w-32"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </label>
        <label className="text-xs text-ink-900/50">
          Источник (для рекламы)
          <select
            className="input mt-1 block w-44"
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
          >
            <option value="">— не привязан</option>
            {(sources.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn" disabled={save.isPending}>
          Добавить
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="text-sm text-ink-900/40">Расходов за период нет.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="py-2">Месяц</th>
                <th className="py-2">Статья</th>
                <th className="py-2">Источник</th>
                <th className="py-2 text-right">Сумма</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr
                  key={e.id}
                  className="border-b border-sand-100 last:border-0"
                >
                  <td className="py-2 whitespace-nowrap">
                    {monthLabel(e.period)} {e.period.slice(0, 4)}
                  </td>
                  <td className="py-2">{e.category}</td>
                  <td className="py-2">
                    {e.source ? (
                      <SourceTag name={e.source.name} color={e.source.color} />
                    ) : (
                      <span className="text-ink-900/35">—</span>
                    )}
                  </td>
                  <td className="py-2 text-right font-semibold">
                    {money(e.amount)}
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      className="text-xs text-ink-900/35 transition-colors hover:text-rose-600"
                      title="Удалить расход"
                      onClick={() => remove.mutate(e.id)}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
