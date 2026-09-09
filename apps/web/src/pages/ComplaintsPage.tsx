/**
 * Жалобы и претензии (доработка 7, модуль 8).
 *
 * Зачем отдельный раздел, а не заметка в карточке заказа: жалоба живёт своей
 * жизнью после закрытия сделки — её разбирают, по ней платят компенсацию, и
 * из неё складывается метрика качества на дашборде. Заметка в сделке этого
 * не даёт: по ней нельзя ни посчитать долю брака, ни увидеть, что разбор
 * висит третью неделю.
 */
import {
  COMPLAINT_OPEN_STATUSES,
  COMPLAINT_REASONS,
  COMPLAINT_SEVERITIES,
  COMPLAINT_SEVERITY_COLORS,
  COMPLAINT_SEVERITY_LABELS,
  COMPLAINT_STATUSES,
  COMPLAINT_STATUS_LABELS,
  type ComplaintInput,
  type ComplaintSeverity,
  type ComplaintStatus,
  type ComplaintUpdateInput,
  complaintInput,
  complaintUpdateInput,
} from "@crmbase/shared";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { ClientPicker } from "../components/ClientPicker";
import { FeatureGate } from "../components/FeatureGate";
import { FieldError, FormErrors } from "../components/FormErrors";
import { Modal } from "../components/Modal";
import { PeriodFilter, usePeriodFilter } from "../components/PeriodFilter";
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  StatCard,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { date, dateTime, fmtMinutes, money, num } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import { useClients, useDeals, useUsers } from "../lib/queries";
import {
  useAddComplaint,
  useComplaintStats,
  useComplaints,
  useUpdateComplaint,
} from "../lib/queries7";
import { toast } from "../lib/toast";
import type { ComplaintRow } from "../lib/types7";

export function ComplaintsPage() {
  return (
    <FeatureGate feature="complaints">
      <ComplaintsScreen />
    </FeatureGate>
  );
}

/** Открыта ли жалоба — по ней ещё не приняли решение. */
function isOpen(status: ComplaintStatus): boolean {
  return COMPLAINT_OPEN_STATUSES.includes(status);
}

/** Цветной бейдж статуса. Открытые выделены, закрытые приглушены. */
function StatusBadge({ status }: { status: ComplaintStatus }) {
  const tone =
    status === "NEW"
      ? "bg-rose-50 text-rose-600 ring-1 ring-rose-200"
      : status === "IN_PROGRESS"
        ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
        : status === "RESOLVED"
          ? "bg-emerald-50 text-emerald-700"
          : "bg-sand-100 text-ink-900/50";
  return (
    <span className={clsx("badge", tone)}>
      {COMPLAINT_STATUS_LABELS[status]}
    </span>
  );
}

/** Бейдж тяжести — цвет берём из общего справочника, чтобы совпадал везде. */
function SeverityBadge({ severity }: { severity: ComplaintSeverity }) {
  const c = COMPLAINT_SEVERITY_COLORS[severity];
  return (
    <span className="badge" style={{ backgroundColor: `${c}1a`, color: c }}>
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: c }}
      />
      {COMPLAINT_SEVERITY_LABELS[severity]}
    </span>
  );
}

function ComplaintsScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { open?: string };
  const filter = usePeriodFilter("month");

  const [status, setStatus] = useState<string>("");
  const [severity, setSeverity] = useState<string>("");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const stats = useComplaintStats(filter.period);
  const list = useComplaints({
    ...filter.period,
    status: status || undefined,
    severity: severity || undefined,
    q: q.trim() || undefined,
  });

  const rows = list.data?.data ?? [];
  const open = rows.find((r) => r.id === search.open) ?? null;
  const s = stats.data;

  return (
    <div>
      <PageHeader
        title="Жалобы"
        subtitle="Претензии клиентов: разбор, сроки и компенсации"
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setCreating(true)}
          >
            + Жалоба
          </button>
        }
      />

      <div className="mb-4 flex justify-end">
        <PeriodFilter state={filter} />
      </div>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Всего жалоб"
          value={num(s?.total ?? 0)}
          hint={
            s?.rate === null || s?.rate === undefined
              ? "за период"
              : `${s.rate}% от заказов периода`
          }
          accent={(s?.total ?? 0) > 0 ? "rose" : "emerald"}
        />
        <StatCard
          label="Открытых"
          value={num(s?.open ?? 0)}
          hint={(s?.open ?? 0) > 0 ? "ждут разбора" : "все разобраны"}
          accent={(s?.open ?? 0) > 0 ? "amber" : "emerald"}
        />
        <StatCard
          label="Срок решения"
          value={
            s?.avgResolutionHours == null
              ? "—"
              : fmtMinutes(s.avgResolutionHours * 60)
          }
          hint="в среднем по закрытым"
        />
        <StatCard
          label="Компенсации"
          value={money(s?.compensationSum ?? 0)}
          hint="выплачено клиентам"
          accent="rose"
        />
      </div>

      {s && s.total > 0 && <Breakdown stats={s} />}

      {/* Фильтры списка */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          aria-label="Поиск по тексту"
          className="input max-w-xs"
          placeholder="Поиск по тексту претензии…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="Статус"
          className="input w-44"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">Все статусы</option>
          {COMPLAINT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {COMPLAINT_STATUS_LABELS[st]}
            </option>
          ))}
        </select>
        <select
          aria-label="Тяжесть"
          className="input w-40"
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
        >
          <option value="">Любая тяжесть</option>
          {COMPLAINT_SEVERITIES.map((sv) => (
            <option key={sv} value={sv}>
              {COMPLAINT_SEVERITY_LABELS[sv]}
            </option>
          ))}
        </select>
      </div>

      {list.isLoading ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState
          title="Не удалось загрузить жалобы"
          onRetry={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Жалоб за период нет"
          hint="Это хорошая новость. Претензию можно зарегистрировать кнопкой сверху — по ней посчитается доля брака и срок разбора."
        />
      ) : (
        <ComplaintTable
          rows={rows}
          total={list.data?.total ?? rows.length}
          onOpen={(id) => navigate({ to: "/complaints", search: { open: id } })}
        />
      )}

      {/* Разбор жалобы */}
      <Modal
        open={!!open}
        onClose={() =>
          navigate({ to: "/complaints", search: { open: undefined } })
        }
        title={open ? `Претензия от ${date(open.createdAt)}` : ""}
        size="lg"
      >
        {open && (
          <ResolveForm
            complaint={open}
            onDone={() =>
              navigate({ to: "/complaints", search: { open: undefined } })
            }
          />
        )}
      </Modal>

      {/* Регистрация */}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Новая претензия"
        size="lg"
      >
        <CreateForm onDone={() => setCreating(false)} />
      </Modal>
    </div>
  );
}

// ───────────────────────── Разбивка по причинам ─────────────────────────

/**
 * Полосы вместо диаграммы: причин восемь, значения мелкие, и столбчатый
 * график здесь читался бы хуже обычного списка с долями.
 */
function Breakdown({
  stats,
}: {
  stats: NonNullable<ReturnType<typeof useComplaintStats>["data"]>;
}) {
  const reasons = Object.entries(stats.byReason)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...reasons.map(([, c]) => c));

  return (
    <div className="card mb-5 grid gap-6 p-5 lg:grid-cols-2">
      <div>
        <p className="label mb-3">Из-за чего жалуются</p>
        {reasons.length === 0 ? (
          <p className="text-sm text-ink-900/40">Нет данных за период</p>
        ) : (
          <div className="space-y-2">
            {reasons.map(([reason, count]) => (
              <div key={reason} className="flex items-center gap-3">
                <span className="w-40 shrink-0 truncate text-sm text-ink-900/70">
                  {reason}
                </span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-sand-100">
                  <span
                    className="block h-full rounded-full bg-brand-500"
                    style={{ width: `${(count / max) * 100}%` }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right text-sm font-semibold">
                  {count}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="label mb-3">По тяжести</p>
        <div className="flex flex-wrap gap-2">
          {COMPLAINT_SEVERITIES.map((sv) => (
            <span
              key={sv}
              className="badge"
              style={{
                backgroundColor: `${COMPLAINT_SEVERITY_COLORS[sv]}14`,
                color: COMPLAINT_SEVERITY_COLORS[sv],
              }}
            >
              {COMPLAINT_SEVERITY_LABELS[sv]}: {stats.bySeverity[sv]}
            </span>
          ))}
        </div>
        <p className="mt-4 text-sm text-ink-900/45">
          Решено {num(stats.resolved)} · отклонено {num(stats.rejected)}
        </p>
      </div>
    </div>
  );
}

// ───────────────────────────── Список ─────────────────────────────

function ComplaintTable({
  rows,
  total,
  onOpen,
}: {
  rows: ComplaintRow[];
  total: number;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-sand-50 text-left text-xs uppercase tracking-wide text-ink-900/45">
            <tr>
              <th className="px-4 py-3">Дата</th>
              <th className="px-4 py-3">Клиент</th>
              <th className="px-4 py-3">Заказ</th>
              <th className="px-4 py-3">Причина</th>
              <th className="px-4 py-3">Тяжесть</th>
              <th className="px-4 py-3">Статус</th>
              <th className="px-4 py-3">Ответственный</th>
              <th className="px-4 py-3 text-right">Компенсация</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sand-100">
            {rows.map((r) => (
              <tr
                key={r.id}
                onClick={() => onOpen(r.id)}
                className={clsx(
                  "cursor-pointer transition-colors hover:bg-sand-50",
                  // Открытая претензия — то, что требует действия сегодня
                  isOpen(r.status) && "bg-rose-50/40",
                )}
              >
                <td className="whitespace-nowrap px-4 py-3 text-ink-900/60">
                  {date(r.createdAt)}
                </td>
                <td className="px-4 py-3">
                  <p className="font-medium">{r.client.name}</p>
                  {r.client.phone && (
                    <p className="text-xs text-ink-900/40">{r.client.phone}</p>
                  )}
                </td>
                <td className="px-4 py-3">
                  {r.deal ? (
                    <Link
                      to="/deals"
                      search={{ open: r.deal.id }}
                      onClick={(e) => e.stopPropagation()}
                      className="text-brand-600 hover:underline focus-visible:underline"
                    >
                      № {r.deal.number}
                    </Link>
                  ) : (
                    <span className="text-ink-900/30">—</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <p>{r.reason}</p>
                  <p className="max-w-md truncate text-xs text-ink-900/40">
                    {r.text}
                  </p>
                </td>
                <td className="px-4 py-3">
                  <SeverityBadge severity={r.severity} />
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={r.status} />
                </td>
                <td className="px-4 py-3 text-ink-900/60">
                  {r.assignee?.name ?? "—"}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {r.compensation ? money(r.compensation) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > rows.length && (
        <p className="border-t border-sand-100 px-4 py-3 text-xs text-ink-900/40">
          Показано {rows.length} из {total}. Уточните период или фильтры.
        </p>
      )}
    </div>
  );
}

// ───────────────────────────── Разбор ─────────────────────────────

function ResolveForm({
  complaint,
  onDone,
}: {
  complaint: ComplaintRow;
  onDone: () => void;
}) {
  const users = useUsers();
  const update = useUpdateComplaint();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string>();

  const [values, setValues] = useState<ComplaintUpdateInput>({
    status: complaint.status,
    severity: complaint.severity,
    assigneeId: complaint.assigneeId ?? "",
    resolution: complaint.resolution ?? "",
    compensation: complaint.compensation ?? undefined,
  });

  // Открыли другую жалобу тем же окном — подставляем её значения
  useEffect(() => {
    setValues({
      status: complaint.status,
      severity: complaint.severity,
      assigneeId: complaint.assigneeId ?? "",
      resolution: complaint.resolution ?? "",
      compensation: complaint.compensation ?? undefined,
    });
    setErrors({});
    setApiError(undefined);
  }, [complaint]);

  const needsResolution =
    values.status === "RESOLVED" || values.status === "REJECTED";

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setApiError(undefined);
        const parsed = complaintUpdateInput.safeParse(values);
        if (!parsed.success) {
          setErrors(zodErrorMap(parsed.error));
          return;
        }
        setErrors({});
        try {
          await update.mutateAsync({ id: complaint.id, data: parsed.data });
          toast("Разбор сохранён");
          onDone();
        } catch (err) {
          setApiError(
            err instanceof ApiError ? err.message : "Не удалось сохранить",
          );
        }
      }}
    >
      <FormErrors errors={errors} apiError={apiError} />

      {/* Суть претензии — только чтение: переписывать слова клиента нельзя */}
      <div className="rounded-xl bg-sand-50 p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <SeverityBadge severity={complaint.severity} />
          <StatusBadge status={complaint.status} />
          <span className="text-sm text-ink-900/50">{complaint.reason}</span>
        </div>
        <p className="whitespace-pre-wrap text-sm">{complaint.text}</p>
        <p className="mt-3 text-xs text-ink-900/40">
          {[
            complaint.client.name,
            complaint.deal && `заказ № ${complaint.deal.number}`,
            complaint.author && `принял ${complaint.author}`,
            dateTime(complaint.createdAt),
            complaint.resolvedAt && `закрыта ${dateTime(complaint.resolvedAt)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label mb-1 block">Статус</span>
          <select
            className="input"
            value={values.status}
            onChange={(e) =>
              setValues((v) => ({
                ...v,
                status: e.target.value as ComplaintStatus,
              }))
            }
          >
            {COMPLAINT_STATUSES.map((st) => (
              <option key={st} value={st}>
                {COMPLAINT_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label mb-1 block">Тяжесть</span>
          <select
            className="input"
            value={values.severity ?? complaint.severity}
            onChange={(e) =>
              setValues((v) => ({
                ...v,
                severity: e.target.value as ComplaintSeverity,
              }))
            }
          >
            {COMPLAINT_SEVERITIES.map((sv) => (
              <option key={sv} value={sv}>
                {COMPLAINT_SEVERITY_LABELS[sv]}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label mb-1 block">Ответственный</span>
          <select
            className="input"
            value={values.assigneeId ?? ""}
            onChange={(e) =>
              setValues((v) => ({ ...v, assigneeId: e.target.value }))
            }
          >
            <option value="">— не назначен —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </label>

        <label className="block">
          <span className="label mb-1 block">Компенсация, ₽</span>
          <input
            className="input"
            inputMode="decimal"
            value={values.compensation ?? ""}
            onChange={(e) =>
              setValues((v) => ({
                ...v,
                compensation:
                  e.target.value === ""
                    ? undefined
                    : Number(e.target.value.replace(",", ".")),
              }))
            }
          />
          <FieldError msg={errors.compensation} />
        </label>
      </div>

      <label className="block">
        <span className="label mb-1 block">
          Итог разбора{needsResolution && " *"}
        </span>
        <textarea
          className="input min-h-28"
          placeholder="Что выяснили и что сделали для клиента"
          value={values.resolution ?? ""}
          onChange={(e) =>
            setValues((v) => ({ ...v, resolution: e.target.value }))
          }
        />
        <FieldError msg={errors.resolution} />
        {needsResolution && (
          <span className="mt-1 block text-xs text-ink-900/40">
            Для «Решена» и «Отклонена» итог обязателен: через полгода никто не
            вспомнит, чем закончился разбор.
          </span>
        )}
      </label>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onDone}>
          Закрыть
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={update.isPending}
        >
          Сохранить
        </button>
      </div>
    </form>
  );
}

// ───────────────────────────── Регистрация ─────────────────────────────

const EMPTY: ComplaintInput = {
  clientId: "",
  dealId: "",
  reason: COMPLAINT_REASONS[0],
  text: "",
  severity: "MEDIUM",
  assigneeId: "",
};

function CreateForm({ onDone }: { onDone: () => void }) {
  const [values, setValues] = useState<ComplaintInput>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string>();

  const clients = useClients();
  const users = useUsers();
  // Заказы только выбранного клиента: жалоба, привязанная к чужому заказу,
  // ломает и разбор, и метрику по клиенту — сервер такую и не примет
  const deals = useDeals(values.clientId ? { clientId: values.clientId } : {});
  const add = useAddComplaint();

  const dealOptions = values.clientId
    ? (deals.data?.data ?? []).filter((d) => d.client?.id === values.clientId)
    : [];

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setApiError(undefined);
        const parsed = complaintInput.safeParse(values);
        if (!parsed.success) {
          setErrors(zodErrorMap(parsed.error));
          return;
        }
        setErrors({});
        try {
          await add.mutateAsync(parsed.data);
          toast("Претензия зарегистрирована");
          onDone();
        } catch (err) {
          setApiError(
            err instanceof ApiError ? err.message : "Не удалось сохранить",
          );
        }
      }}
    >
      <FormErrors
        errors={errors}
        apiError={apiError}
        labelFor={(k) =>
          ({
            clientId: "Клиент",
            reason: "Причина",
            text: "Суть претензии",
          })[k]
        }
      />

      <div>
        <span className="label mb-1 block">Клиент *</span>
        <ClientPicker
          clients={clients.data?.data ?? []}
          value={values.clientId}
          onChange={(id) =>
            // Смена клиента сбрасывает заказ: прошлый выбор к нему не относится
            setValues((v) => ({ ...v, clientId: id, dealId: "" }))
          }
        />
        <FieldError msg={errors.clientId} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label mb-1 block">Заказ</span>
          <select
            className="input"
            value={values.dealId ?? ""}
            disabled={!values.clientId}
            onChange={(e) =>
              setValues((v) => ({ ...v, dealId: e.target.value }))
            }
          >
            <option value="">— без привязки —</option>
            {dealOptions.map((d) => (
              <option key={d.id} value={d.id}>
                № {d.number} · {d.title}
              </option>
            ))}
          </select>
          {!values.clientId && (
            <span className="mt-1 block text-xs text-ink-900/40">
              сначала выберите клиента
            </span>
          )}
        </label>

        <label className="block">
          <span className="label mb-1 block">Причина *</span>
          <select
            className="input"
            value={values.reason}
            onChange={(e) =>
              setValues((v) => ({ ...v, reason: e.target.value }))
            }
          >
            {COMPLAINT_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label mb-1 block">Тяжесть</span>
          <select
            className="input"
            value={values.severity}
            onChange={(e) =>
              setValues((v) => ({
                ...v,
                severity: e.target.value as ComplaintSeverity,
              }))
            }
          >
            {COMPLAINT_SEVERITIES.map((sv) => (
              <option key={sv} value={sv}>
                {COMPLAINT_SEVERITY_LABELS[sv]}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label mb-1 block">Ответственный</span>
          <select
            className="input"
            value={values.assigneeId ?? ""}
            onChange={(e) =>
              setValues((v) => ({ ...v, assigneeId: e.target.value }))
            }
          >
            <option value="">— не назначен —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className="label mb-1 block">Суть претензии *</span>
        <textarea
          className="input min-h-28"
          placeholder="Записывайте словами клиента: при разборе важна формулировка, а не пересказ"
          value={values.text}
          onChange={(e) => setValues((v) => ({ ...v, text: e.target.value }))}
        />
        <FieldError msg={errors.text} />
      </label>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onDone}>
          Отмена
        </button>
        <button type="submit" className="btn-primary" disabled={add.isPending}>
          Зарегистрировать
        </button>
      </div>
    </form>
  );
}
