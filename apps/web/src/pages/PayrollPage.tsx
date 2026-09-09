/**
 * Зарплата и мотивация (доработка 7, модуль 6): начисления мастерам —
 * процент от работ, ставка за изделие, оклад и разовые премии/удержания.
 * Вкладка «Начисления» — сводка по сотрудникам и журнал записей за период,
 * «Правила» — кому и сколько начислять (личное правило перекрывает правило
 * роли, см. `pickPayrollRule` в `@crmbase/shared`).
 */
import {
  PAYROLL_KINDS,
  PAYROLL_KIND_HINTS,
  PAYROLL_KIND_LABELS,
  PAYROLL_STATUS_LABELS,
  ROLE_LABELS,
  payrollEntryInput,
  payrollRuleInput,
  type PayrollEntryInput,
  type PayrollKind,
  type PayrollRuleInput,
  type Role,
} from "@crmbase/shared";
import { Link, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { FeatureGate } from "../components/FeatureGate";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import { EmptyState, Loading, PageHeader, StatCard } from "../components/ui";
import { ApiError } from "../lib/api";
import { dateTime, money, num, toDateInput } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import { useDeals, useUsers } from "../lib/queries";
import {
  useAccruePayroll,
  useAddPayrollEntry,
  useCancelEntry,
  useDeletePayrollRule,
  usePayEntry,
  usePayrollEntries,
  usePayrollRules,
  usePayrollSummary,
  useSavePayrollRule,
} from "../lib/queries7";
import { toast } from "../lib/toast";
import type { PayrollEntryRow, PayrollRuleRow } from "../lib/types7";

/** Текущий месяц в формате «ГГГГ-ММ» — значение по умолчанию для периода. */
function currentPeriod(): string {
  return toDateInput(new Date()).slice(0, 7);
}

export function PayrollPage() {
  return (
    <FeatureGate feature="payroll">
      <PayrollScreen />
    </FeatureGate>
  );
}

// ───────────────────────── Вкладки раздела ─────────────────────────

type Tab = "entries" | "rules";

const TABS: { key: Tab; label: string }[] = [
  { key: "entries", label: "Начисления" },
  { key: "rules", label: "Правила" },
];

function PayrollScreen() {
  const search = useSearch({ from: "/payroll" });
  const [period, setPeriod] = useState(
    search.period && /^\d{4}-\d{2}$/.test(search.period)
      ? search.period
      : currentPeriod(),
  );
  const [tab, setTab] = useState<Tab>("entries");
  const [confirmAccrue, setConfirmAccrue] = useState(false);
  const [formEntry, setFormEntry] = useState(false);
  const accrue = useAccruePayroll();

  return (
    <div>
      <PageHeader
        title="Зарплата"
        subtitle="Начисления мастерам: процент от работ, ставка за изделие, оклад и премии"
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-ink-900/60">
              Период
              <input
                type="month"
                aria-label="Период"
                className="input w-40"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn-outline"
              onClick={() => setConfirmAccrue(true)}
            >
              Рассчитать за период
            </button>
          </>
        }
      />

      <div className="mb-5 flex flex-wrap gap-1 rounded-xl bg-sand-100 p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={clsx(
              "rounded-lg px-4 py-2 text-sm font-semibold transition-colors",
              tab === t.key
                ? "bg-white text-ink-900 shadow-sm"
                : "text-ink-900/50 hover:text-ink-900/80",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "entries" && (
        <EntriesTab period={period} onAdd={() => setFormEntry(true)} />
      )}
      {tab === "rules" && <RulesTab />}

      {formEntry && (
        <PayrollEntryForm period={period} onClose={() => setFormEntry(false)} />
      )}

      <Modal
        open={confirmAccrue}
        onClose={() => setConfirmAccrue(false)}
        title="Рассчитать начисления за период?"
      >
        <p className="text-ink-900/70">
          Прогон посчитает начисления мастерам по заказам, закрытым в{" "}
          <strong>{period}</strong>, и оклады за месяц по действующим правилам.
          Повторный прогон за уже посчитанный период ничего не задвоит.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setConfirmAccrue(false)}
          >
            Отмена
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={accrue.isPending}
            onClick={async () => {
              try {
                const res = await accrue.mutateAsync(period);
                toast(
                  `Начислений создано: ${res.created}, уже было: ${res.skipped} (всего заказов и окладов под расчёт: ${res.total})`,
                );
              } catch (err) {
                toast(
                  err instanceof ApiError
                    ? err.message
                    : "Не удалось рассчитать начисления",
                  "error",
                );
              } finally {
                setConfirmAccrue(false);
              }
            }}
          >
            {accrue.isPending ? "Считаем…" : "Рассчитать"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

// ───────────────────────────── Начисления ─────────────────────────────

function PayrollStatusBadge({ status }: { status: PayrollEntryRow["status"] }) {
  const cls =
    status === "PAID"
      ? "bg-emerald-100 text-emerald-700"
      : status === "CANCELED"
        ? "bg-sand-200 text-ink-900/50"
        : "bg-amber-100 text-amber-700";
  return (
    <span className={clsx("badge", cls)}>{PAYROLL_STATUS_LABELS[status]}</span>
  );
}

function EntriesTab({ period, onAdd }: { period: string; onAdd: () => void }) {
  const summary = usePayrollSummary(period);
  const users = useUsers();
  const [userId, setUserId] = useState("");
  const [status, setStatus] = useState("");
  const entries = usePayrollEntries({
    period,
    userId: userId || undefined,
    status: status || undefined,
  });
  const payEntry = usePayEntry();
  const cancelEntry = useCancelEntry();

  const s = summary.data;
  const rows = entries.data ?? [];

  return (
    <div>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Начислено"
          value={money(s?.total.accrued ?? 0)}
          hint={`за ${period}`}
        />
        <StatCard
          label="Выплачено"
          value={money(s?.total.paid ?? 0)}
          accent="emerald"
        />
        <StatCard
          label="К выплате"
          value={money(s?.total.due ?? 0)}
          accent={s?.total.due ? "amber" : "brand"}
        />
        <StatCard
          label="Заказов в расчёте"
          value={num(s?.total.dealsCount ?? 0)}
        />
      </div>

      {summary.isLoading ? (
        <Loading />
      ) : (s?.rows ?? []).length === 0 ? (
        <EmptyState
          title="Начислений за период нет"
          hint="Нажмите «Рассчитать за период» или добавьте премию сотруднику вручную."
        />
      ) : (
        <div className="card mb-6 overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Сотрудник</th>
                <th className="px-4 py-3">Роль</th>
                <th className="px-4 py-3 text-right">Заказов</th>
                <th className="px-4 py-3 text-right">Начислено</th>
                <th className="px-4 py-3 text-right">Выплачено</th>
                <th className="px-4 py-3 text-right">К выплате</th>
                <th className="px-4 py-3">По видам</th>
              </tr>
            </thead>
            <tbody>
              {(s?.rows ?? []).map((r) => (
                <tr
                  key={r.userId}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="px-4 py-3 font-medium">{r.name}</td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {ROLE_LABELS[r.role]}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {num(r.dealsCount)}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {money(r.accrued)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {money(r.paid)}
                  </td>
                  <td
                    className={clsx(
                      "px-4 py-3 text-right font-semibold tabular-nums",
                      r.due > 0 && "text-amber-700",
                    )}
                  >
                    {money(r.due)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {PAYROLL_KINDS.filter((k) => r.byKind[k]).map((k) => (
                        <span
                          key={k}
                          className="badge bg-sand-100 text-ink-900/60"
                        >
                          {PAYROLL_KIND_LABELS[k]}: {money(r.byKind[k])}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Сотрудник"
            className="input w-52"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          >
            <option value="">Все сотрудники</option>
            {(users.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Статус"
            className="input w-44"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Все статусы</option>
            {Object.entries(PAYROLL_STATUS_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn-primary" onClick={onAdd}>
          + Премия
        </button>
      </div>

      {entries.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Записей нет"
          hint="Измените фильтр или добавьте премию сотруднику вручную."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Дата</th>
                <th className="px-4 py-3">Сотрудник</th>
                <th className="px-4 py-3">Заказ</th>
                <th className="px-4 py-3">Вид</th>
                <th className="px-4 py-3 text-right">База</th>
                <th className="px-4 py-3 text-right">Сумма</th>
                <th className="px-4 py-3">Статус</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((en) => (
                <tr
                  key={en.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="whitespace-nowrap px-4 py-3">
                    {dateTime(en.createdAt)}
                  </td>
                  <td className="px-4 py-3">{en.user?.name ?? "—"}</td>
                  <td className="px-4 py-3">
                    {en.deal ? (
                      <Link
                        to="/deals"
                        search={{ open: en.deal.id }}
                        className="text-brand-600 transition-colors hover:text-brand-700 hover:underline"
                      >
                        №{en.deal.number}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {PAYROLL_KIND_LABELS[en.kind]}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-900/50">
                    {en.base != null ? money(en.base) : "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {money(en.amount)}
                  </td>
                  <td className="px-4 py-3">
                    <PayrollStatusBadge status={en.status} />
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {en.status === "ACCRUED" && (
                      <>
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1 text-xs"
                          disabled={payEntry.isPending}
                          onClick={() =>
                            payEntry.mutate(en.id, {
                              onSuccess: () => toast("Отмечено как выплачено"),
                              onError: (e) =>
                                toast(
                                  e instanceof ApiError
                                    ? e.message
                                    : "Не удалось отметить выплату",
                                  "error",
                                ),
                            })
                          }
                        >
                          Выплачено
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1 text-xs text-rose-600"
                          disabled={cancelEntry.isPending}
                          onClick={() =>
                            cancelEntry.mutate(en.id, {
                              onSuccess: () => toast("Начисление отменено"),
                              onError: (e) =>
                                toast(
                                  e instanceof ApiError
                                    ? e.message
                                    : "Не удалось отменить",
                                  "error",
                                ),
                            })
                          }
                        >
                          Отменить
                        </button>
                      </>
                    )}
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

function PayrollEntryForm({
  period,
  onClose,
}: {
  period: string;
  onClose: () => void;
}) {
  const users = useUsers();
  const addEntry = useAddPayrollEntry();
  const [userId, setUserId] = useState("");
  const [dealQuery, setDealQuery] = useState("");
  const [dealId, setDealId] = useState("");
  const deals = useDeals({ search: dealQuery || undefined, limit: 20 });
  const [kind, setKind] = useState<PayrollKind>("BONUS");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(undefined);
    const parsed = payrollEntryInput.safeParse({
      userId,
      dealId,
      period,
      kind,
      amount: Number(amount),
      note,
    } as PayrollEntryInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await addEntry.mutateAsync(parsed.data);
      toast("Начисление добавлено");
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
      else toast("Не удалось сохранить", "error");
    }
  }

  return (
    <Modal open onClose={onClose} title="Начисление вручную" size="lg">
      <form onSubmit={submit} className="space-y-4">
        <FormErrors errors={errors} apiError={apiError} />

        <div>
          <label className="label" htmlFor="ef-user">
            Сотрудник *
          </label>
          <select
            id="ef-user"
            className="input"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          >
            <option value="">— выберите —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {ROLE_LABELS[u.role]}
                </option>
              ))}
          </select>
          <FieldError msg={errors.userId} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="ef-kind">
              Вид начисления
            </label>
            <select
              id="ef-kind"
              className="input"
              value={kind}
              onChange={(e) => setKind(e.target.value as PayrollKind)}
            >
              {PAYROLL_KINDS.map((k) => (
                <option key={k} value={k}>
                  {PAYROLL_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="ef-amount">
              Сумма, ₽ *
            </label>
            <input
              id="ef-amount"
              className="input"
              inputMode="decimal"
              placeholder="Отрицательное значение — удержание"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <FieldError msg={errors.amount} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="ef-deal-q">
            Заказ (необязательно)
          </label>
          <input
            id="ef-deal-q"
            className="input mb-2"
            placeholder="Поиск заказа: номер, клиент…"
            value={dealQuery}
            onChange={(e) => setDealQuery(e.target.value)}
          />
          <select
            id="ef-deal"
            aria-label="Заказ"
            className="input"
            value={dealId}
            onChange={(e) => setDealId(e.target.value)}
          >
            <option value="">— не привязано —</option>
            {(deals.data?.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                №{d.number} — {d.title}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="ef-note">
            Примечание
          </label>
          <textarea
            id="ef-note"
            className="input min-h-16"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={addEntry.isPending}
          >
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ───────────────────────────── Правила ─────────────────────────────

function RulesTab() {
  const rules = usePayrollRules();
  const removeRule = useDeletePayrollRule();
  const [form, setForm] = useState<PayrollRuleRow | null | undefined>();
  const [toDelete, setToDelete] = useState<PayrollRuleRow | null>(null);
  const rows = rules.data ?? [];

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          className="btn-primary"
          onClick={() => setForm(null)}
        >
          + Правило
        </button>
      </div>

      {rules.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Правил пока нет"
          hint="Задайте процент от работ, ставку за изделие или оклад — лично сотруднику или на роль."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">На кого</th>
                <th className="px-4 py-3">Вид</th>
                <th className="px-4 py-3 text-right">Значение</th>
                <th className="px-4 py-3">Активно</th>
                <th className="px-4 py-3">Примечание</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className={clsx(
                    "border-b border-sand-100 last:border-0 hover:bg-sand-50",
                    !r.active && "opacity-50",
                  )}
                >
                  <td className="px-4 py-3">
                    {r.userId ? (
                      <>
                        <span className="font-medium">
                          {r.user?.name ?? "сотрудник"}
                        </span>
                        <span className="ml-1 text-xs text-ink-900/40">
                          лично
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-medium">
                          {r.role ? ROLE_LABELS[r.role] : "—"}
                        </span>
                        <span className="ml-1 text-xs text-ink-900/40">
                          роль
                        </span>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {PAYROLL_KIND_LABELS[r.kind]}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {r.kind === "PERCENT_WORK"
                      ? `${num(r.value)} %`
                      : money(r.value)}
                  </td>
                  <td className="px-4 py-3">{r.active ? "да" : "нет"}</td>
                  <td className="px-4 py-3 text-ink-900/50">{r.note ?? ""}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setForm(r)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs text-rose-600"
                      onClick={() => setToDelete(r)}
                    >
                      Удалить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={form !== undefined}
        onClose={() => setForm(undefined)}
        title={form ? "Правило начисления" : "Новое правило"}
      >
        <PayrollRuleForm rule={form} onDone={() => setForm(undefined)} />
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить правило?"
        message="Правило будет удалено. Уже проведённые начисления это не затронет."
        onCancel={() => setToDelete(null)}
        loading={removeRule.isPending}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removeRule.mutateAsync(toDelete.id);
            toast("Правило удалено");
          } catch (e) {
            toast(
              e instanceof ApiError ? e.message : "Не удалось удалить",
              "error",
            );
          } finally {
            setToDelete(null);
          }
        }}
      />
    </div>
  );
}

function PayrollRuleForm({
  rule,
  onDone,
}: {
  rule?: PayrollRuleRow | null;
  onDone: () => void;
}) {
  const users = useUsers();
  const save = useSavePayrollRule();
  const [target, setTarget] = useState<"user" | "role">(
    rule?.userId ? "user" : "role",
  );
  const [userId, setUserId] = useState(rule?.userId ?? "");
  const [role, setRole] = useState<Role | "">(rule?.role ?? "");
  const [kind, setKind] = useState<PayrollKind>(rule?.kind ?? "PERCENT_WORK");
  const [value, setValue] = useState(rule ? String(rule.value) : "");
  const [active, setActive] = useState(rule?.active ?? true);
  const [note, setNote] = useState(rule?.note ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(undefined);
    const parsed = payrollRuleInput.safeParse({
      userId: target === "user" ? userId : "",
      role: target === "role" ? role : "",
      kind,
      value: Number(value),
      active,
      note,
    } as PayrollRuleInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ id: rule?.id, data: parsed.data });
      toast(rule ? "Правило обновлено" : "Правило добавлено");
      onDone();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
      else toast("Не удалось сохранить", "error");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FormErrors errors={errors} apiError={apiError} />

      <div className="flex gap-1 rounded-xl bg-sand-100 p-1">
        <button
          type="button"
          className={clsx(
            "flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
            target === "user"
              ? "bg-white text-ink-900 shadow-sm"
              : "text-ink-900/50 hover:text-ink-900/80",
          )}
          onClick={() => setTarget("user")}
        >
          На сотрудника
        </button>
        <button
          type="button"
          className={clsx(
            "flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
            target === "role"
              ? "bg-white text-ink-900 shadow-sm"
              : "text-ink-900/50 hover:text-ink-900/80",
          )}
          onClick={() => setTarget("role")}
        >
          На роль
        </button>
      </div>
      <p className="text-xs text-ink-900/40">
        Личное правило перекрывает правило роли: если у сотрудника уже есть
        своё, общее правило для его роли к нему применяться не будет.
      </p>

      {target === "user" ? (
        <div>
          <label className="label" htmlFor="rf-user">
            Сотрудник *
          </label>
          <select
            id="rf-user"
            className="input"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          >
            <option value="">— выберите —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {ROLE_LABELS[u.role]}
                </option>
              ))}
          </select>
          <FieldError msg={errors.userId} />
        </div>
      ) : (
        <div>
          <label className="label" htmlFor="rf-role">
            Роль *
          </label>
          <select
            id="rf-role"
            className="input"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="">— выберите —</option>
            {Object.entries(ROLE_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <FieldError msg={errors.userId} />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="rf-kind">
            Вид начисления
          </label>
          <select
            id="rf-kind"
            className="input"
            value={kind}
            onChange={(e) => setKind(e.target.value as PayrollKind)}
          >
            {PAYROLL_KINDS.map((k) => (
              <option key={k} value={k}>
                {PAYROLL_KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-900/40">
            {PAYROLL_KIND_HINTS[kind]}
          </p>
        </div>
        <div>
          <label className="label" htmlFor="rf-value">
            Значение, {kind === "PERCENT_WORK" ? "%" : "₽"} *
          </label>
          <input
            id="rf-value"
            className="input"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <FieldError msg={errors.value} />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="rf-note">
          Примечание
        </label>
        <textarea
          id="rf-note"
          className="input min-h-16"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        активно
      </label>

      <div className="flex justify-end gap-2 pt-2">
        <button type="button" className="btn-ghost" onClick={onDone}>
          Отмена
        </button>
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          Сохранить
        </button>
      </div>
    </form>
  );
}
