/**
 * «Доставка» (доработка 7, п. 7) — курьерская логистика: вывоз изделия
 * от клиента и доставка готового заказа.
 *
 * Экран раздваивается по роли — это два разных продукта под одним адресом:
 *  - курьеру (роль COURIER) показываем только его маршрут на выбранный день
 *    крупными карточками под палец. Сервер курьеру суммы заказа, оплаты и
 *    клиентскую базу не отдаёт вовсе (см. courierDeliverySelect в
 *    apps/api/src/routes/delivery.ts) — здесь их и подавно не выводим;
 *  - офису (ADMIN/DIRECTOR/MANAGER/EMPLOYEE) — сводка дня, список рейсов,
 *    назначение курьера, порядок маршрута и создание нового рейса.
 *
 * Часть офисных действий (создание, назначение курьера, порядок маршрута,
 * сводка) на сервере доступна только ADMIN/DIRECTOR/MANAGER
 * (requireManager) — сотруднику (EMPLOYEE) раздел открыт на просмотр и
 * смену статуса, поэтому такие элементы управления скрываем по роли, а не
 * ловим 403 постфактum.
 */
import {
  DELIVERY_KIND_LABELS,
  DELIVERY_STATUS_COLORS,
  DELIVERY_STATUS_LABELS,
  DELIVERY_TRANSITIONS,
  type DeliveryInput,
  type DeliveryKind,
  type DeliveryStatus,
  deliveryInput,
  isCourier,
} from "@crmbase/shared";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { FeatureGate } from "../components/FeatureGate";
import { DeliveryCalendar } from "../components/DeliveryCalendar";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  StatCard,
} from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { money, num, toDateInput } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import { useDeals } from "../lib/queries";
import {
  useCouriers,
  useDeleteDelivery,
  useDeliveries,
  useDeliveryStatus,
  useDeliverySummary,
  useMyRoute,
  useReorderRoute,
  useSaveDelivery,
} from "../lib/queries7";
import { toast } from "../lib/toast";
import type { DeliveryRow } from "../lib/types7";

export function DeliveryPage() {
  return (
    <FeatureGate feature="delivery">
      <DeliveryContent />
    </FeatureGate>
  );
}

/** Время рейса без даты — день и так выбран, повторять его в каждой карточке незачем. */
function timeLabel(iso: string | null): string {
  if (!iso) return "без времени";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Изделие заказа одной строкой — то немногое, что курьеру нужно узнать о вещи. */
function itemLine(deal: DeliveryRow["deal"]): string {
  return (
    [deal.itemBrand, deal.itemColor].filter(Boolean).join(", ") ||
    deal.itemName ||
    deal.title
  );
}

function DeliveryContent() {
  const { user } = useAuth();
  const search = useSearch({ from: "/delivery" });
  const navigate = useNavigate({ from: "/delivery" });
  const [date, setDate] = useState(search.date ?? toDateInput(new Date()));

  const changeDate = (v: string) => {
    setDate(v);
    navigate({ search: { date: v || undefined } });
  };

  return (
    <>
      {isCourier(user?.role) ? (
        <CourierRoute date={date} onDateChange={changeDate} />
      ) : (
        <OfficeRoute date={date} onDateChange={changeDate} />
      )}
    </>
  );
}

// ═══════════════════════════ Курьер ═══════════════════════════

function CourierRoute({
  date,
  onDateChange,
}: {
  date: string;
  onDateChange: (v: string) => void;
}) {
  // GET /delivery/my отдаёт { date, deliveries } — хук queries7.ts типизирует
  // ответ как DeliveryRow[] (типизация писалась под будущую доработку хука),
  // поэтому распаковываем оба варианта формы ответа, чтобы страница не упала,
  // какой бы из них ни пришёл по сети.
  const myRoute = useMyRoute(date);
  const raw = myRoute.data as unknown as
    | { date: string; deliveries: DeliveryRow[] }
    | DeliveryRow[]
    | undefined;
  const rows: DeliveryRow[] = Array.isArray(raw)
    ? raw
    : (raw?.deliveries ?? []);

  const [failFor, setFailFor] = useState<DeliveryRow | null>(null);
  const statusMutation = useDeliveryStatus();

  const setStatus = (row: DeliveryRow, status: DeliveryStatus) => {
    if (status === "FAILED") {
      setFailFor(row);
      return;
    }
    statusMutation.mutate(
      { id: row.id, status },
      {
        onError: (e) =>
          toast(
            e instanceof ApiError ? e.message : "Не удалось изменить статус",
            "error",
          ),
      },
    );
  };

  return (
    <div>
      <PageHeader title="Мой маршрут" subtitle="Рейсы на выбранный день" />
      <DeliveryCalendar date={date} onSelect={onDateChange} />

      <input
        aria-label="Дата маршрута"
        type="date"
        className="input mb-5 !w-full text-base"
        value={date}
        onChange={(e) => onDateChange(e.target.value)}
      />

      {myRoute.isLoading ? (
        <Loading />
      ) : myRoute.isError ? (
        <ErrorState
          title="Не удалось загрузить маршрут"
          onRetry={() => myRoute.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="На этот день рейсов нет"
          hint="Загляните к диспетчеру или выберите другой день"
        />
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <CourierCard
              key={row.id}
              row={row}
              onStatus={(s) => setStatus(row, s)}
              pending={statusMutation.isPending}
            />
          ))}
        </div>
      )}

      {failFor && (
        <FailReasonModal
          row={failFor}
          onClose={() => setFailFor(null)}
          onSubmit={(reason) => {
            statusMutation.mutate(
              { id: failFor.id, status: "FAILED", failReason: reason },
              {
                onSuccess: () => setFailFor(null),
                onError: (e) =>
                  toast(
                    e instanceof ApiError
                      ? e.message
                      : "Не удалось изменить статус",
                    "error",
                  ),
              },
            );
          }}
          pending={statusMutation.isPending}
        />
      )}
    </div>
  );
}

/** Крупная карточка рейса — mobile-first, под палец на телефоне курьера. */
function CourierCard({
  row,
  onStatus,
  pending,
}: {
  row: DeliveryRow;
  onStatus: (s: DeliveryStatus) => void;
  pending: boolean;
}) {
  const color = DELIVERY_STATUS_COLORS[row.status];
  const transitions = DELIVERY_TRANSITIONS[row.status];

  return (
    <div className="card p-4" style={{ borderLeft: `4px solid ${color}` }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="badge"
          style={{ backgroundColor: `${color}1a`, color }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: color }}
          />
          {DELIVERY_STATUS_LABELS[row.status]}
        </span>
        <span className="text-sm font-semibold text-ink-900/60">
          {DELIVERY_KIND_LABELS[row.kind]} · {timeLabel(row.plannedAt)}
        </span>
      </div>

      <p className="mt-3 text-lg font-semibold">
        №{row.deal.number} · {itemLine(row.deal)}
      </p>

      {row.address ? (
        <a
          href={`https://yandex.ru/maps/?text=${encodeURIComponent(row.address)}`}
          target="_blank"
          rel="noreferrer"
          className="mt-2 block rounded-xl bg-sand-100 px-3 py-2.5 text-base text-brand-700 transition-transform hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 active:translate-y-0"
        >
          📍 {row.address}
        </a>
      ) : (
        <p className="mt-2 text-sm text-ink-900/40">Адрес не указан</p>
      )}

      {row.contact && (
        <a
          href={`tel:${row.contact}`}
          className="mt-2 block rounded-xl bg-sand-100 px-3 py-2.5 text-base text-brand-700 transition-transform hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 active:translate-y-0"
        >
          📞 {row.contact}
        </a>
      )}

      {row.note && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-ink-900/70">
          {row.note}
        </p>
      )}

      {row.status === "FAILED" && row.failReason && (
        <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
          Причина срыва: {row.failReason}
        </p>
      )}

      {transitions.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {transitions.map((to) => (
            <button
              key={to}
              type="button"
              disabled={pending}
              onClick={() => onStatus(to)}
              className={clsx(
                "btn min-h-[44px] py-3.5 text-base",
                to === "DONE"
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : to === "FAILED"
                    ? "border border-rose-300 bg-white text-rose-600 hover:bg-rose-50"
                    : "btn-outline",
              )}
            >
              {DELIVERY_STATUS_LABELS[to]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Причина срыва рейса — сервер её требует при переходе в FAILED. */
function FailReasonModal({
  row,
  onClose,
  onSubmit,
  pending,
}: {
  row: DeliveryRow;
  onClose: () => void;
  onSubmit: (reason: string) => void;
  pending: boolean;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal open onClose={onClose} title="Рейс не состоялся" size="md">
      <p className="text-sm text-ink-900/60">
        №{row.deal.number} · {itemLine(row.deal)}
      </p>
      <label className="label mt-4" htmlFor="fail-reason">
        Почему рейс не состоялся *
      </label>
      <textarea
        id="fail-reason"
        autoFocus
        className="input min-h-24"
        placeholder="Например: клиента нет дома, номер недоступен…"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          Отмена
        </button>
        <button
          type="button"
          className="btn bg-rose-600 text-white hover:bg-rose-700"
          disabled={!reason.trim() || pending}
          onClick={() => onSubmit(reason.trim())}
        >
          {pending ? "Сохранение…" : "Подтвердить"}
        </button>
      </div>
    </Modal>
  );
}

// ═══════════════════════════ Офис ═══════════════════════════

type StatusFilter = DeliveryStatus | "";
type KindFilter = DeliveryKind | "";

function OfficeRoute({
  date,
  onDateChange,
}: {
  date: string;
  onDateChange: (v: string) => void;
}) {
  const { user } = useAuth();
  // Создание рейса, назначение курьера, порядок маршрута и сводка на
  // сервере доступны только ADMIN/DIRECTOR/MANAGER (requireManager) —
  // сотруднику раздел открыт на просмотр и фильтры.
  const canManage =
    user?.role === "ADMIN" ||
    user?.role === "DIRECTOR" ||
    user?.role === "MANAGER";
  const canDelete = user?.role === "ADMIN" || user?.role === "DIRECTOR";

  const [status, setStatus] = useState<StatusFilter>("");
  const [courierId, setCourierId] = useState("");
  const [kind, setKind] = useState<KindFilter>("");
  const [createOpen, setCreateOpen] = useState(false);
  const [toDelete, setToDelete] = useState<DeliveryRow | null>(null);

  const deliveries = useDeliveries({
    date,
    status: status || undefined,
    courierId: courierId || undefined,
    kind: kind || undefined,
  });
  const couriers = useCouriers();
  const summary = useDeliverySummary(
    { from: date, to: `${date}T23:59:59` },
    canManage,
  );
  const reorder = useReorderRoute();
  const removeDelivery = useDeleteDelivery();
  const saveDelivery = useSaveDelivery();

  const rows = deliveries.data ?? [];

  // Соседняя перестановка внутри текущего (уже отфильтрованного) списка —
  // именно его порядок и отправляем на сервер целиком, позициями 0..N-1.
  const move = (id: string, dir: -1 | 1) => {
    const idx = rows.findIndex((r) => r.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= rows.length) return;
    const next = [...rows];
    [next[idx], next[swap]] = [next[swap]!, next[idx]!];
    reorder.mutate(
      next.map((r) => r.id),
      {
        onError: (e) =>
          toast(
            e instanceof ApiError ? e.message : "Не удалось изменить порядок",
            "error",
          ),
      },
    );
  };

  const assignCourier = (row: DeliveryRow, nextCourierId: string) => {
    const data: DeliveryInput = {
      dealId: row.dealId ?? row.deal.id,
      kind: row.kind,
      courierId: nextCourierId,
      address: row.address ?? "",
      contact: row.contact ?? "",
      plannedAt: row.plannedAt ?? "",
      cost: row.cost ?? undefined,
      note: row.note ?? "",
    };
    saveDelivery.mutate(
      { id: row.id, data },
      {
        onError: (e) =>
          toast(
            e instanceof ApiError ? e.message : "Не удалось назначить курьера",
            "error",
          ),
      },
    );
  };

  return (
    <div>
      <PageHeader
        title="Доставка"
        subtitle="Маршруты курьеров: вывоз изделия от клиента и доставка готового заказа"
        actions={
          canManage && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setCreateOpen(true)}
            >
              + Новый рейс
            </button>
          )
        }
      />

      <DeliveryCalendar date={date} onSelect={onDateChange} />
      {canManage && summary.data && (
        <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label="Рейсов за день" value={num(summary.data.total)} />
          <StatCard
            label="Выполнено"
            value={num(summary.data.done)}
            accent="emerald"
          />
          <StatCard
            label="Сорвано"
            value={num(summary.data.failed)}
            accent={summary.data.failed > 0 ? "rose" : "emerald"}
          />
          <StatCard
            label="Доля успеха"
            value={
              summary.data.successRate === null
                ? "—"
                : `${summary.data.successRate}%`
            }
            hint="от рейсов с исходом"
          />
          <StatCard
            label="Сумма доставки"
            value={money(summary.data.costSum)}
          />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          aria-label="Дата маршрута"
          type="date"
          className="input !w-auto"
          value={date}
          onChange={(e) => onDateChange(e.target.value)}
        />
        <select
          aria-label="Статус"
          className="input !w-auto"
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
        >
          <option value="">Все статусы</option>
          {Object.entries(DELIVERY_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Курьер"
          className="input !w-auto"
          value={courierId}
          onChange={(e) => setCourierId(e.target.value)}
        >
          <option value="">Все курьеры</option>
          {(couriers.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Тип рейса"
          className="input !w-auto"
          value={kind}
          onChange={(e) => setKind(e.target.value as KindFilter)}
        >
          <option value="">Все типы</option>
          {Object.entries(DELIVERY_KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {deliveries.isLoading ? (
        <Loading />
      ) : deliveries.isError ? (
        <ErrorState
          title="Не удалось загрузить рейсы"
          onRetry={() => deliveries.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title="На эту дату рейсов нет"
          hint="Измените фильтры или добавьте новый рейс"
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/45">
                <th className="px-4 py-3">Тип</th>
                <th className="px-4 py-3">Заказ</th>
                <th className="px-4 py-3">Клиент</th>
                <th className="px-4 py-3">Адрес</th>
                <th className="px-4 py-3">Время</th>
                <th className="px-4 py-3">Статус</th>
                <th className="px-4 py-3">Курьер</th>
                {canManage && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr
                  key={row.id}
                  className="border-b border-sand-100 last:border-0"
                >
                  <td className="px-4 py-3 whitespace-nowrap">
                    {DELIVERY_KIND_LABELS[row.kind]}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      to="/deals"
                      search={{ open: row.deal.id }}
                      className="font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                    >
                      №{row.deal.number}
                    </Link>
                    <div className="text-xs text-ink-900/45">
                      {itemLine(row.deal)}
                    </div>
                  </td>
                  <td className="px-4 py-3">{row.deal.client?.name ?? "—"}</td>
                  <td
                    className="px-4 py-3 max-w-[220px] truncate"
                    title={row.address ?? ""}
                  >
                    {row.address || "—"}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {timeLabel(row.plannedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className="badge"
                      style={{
                        backgroundColor: `${DELIVERY_STATUS_COLORS[row.status]}1a`,
                        color: DELIVERY_STATUS_COLORS[row.status],
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: DELIVERY_STATUS_COLORS[row.status],
                        }}
                      />
                      {DELIVERY_STATUS_LABELS[row.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {canManage ? (
                      <select
                        aria-label="Назначить курьера"
                        className="input !w-auto py-1.5 text-sm"
                        value={row.courierId ?? ""}
                        disabled={saveDelivery.isPending}
                        onChange={(e) => assignCourier(row, e.target.value)}
                      >
                        <option value="">Без курьера</option>
                        {(couriers.data ?? []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      (row.courier?.name ?? "—")
                    )}
                  </td>
                  {canManage && (
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1"
                          aria-label="Поднять выше"
                          disabled={idx === 0 || reorder.isPending}
                          onClick={() => move(row.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1"
                          aria-label="Опустить ниже"
                          disabled={
                            idx === rows.length - 1 || reorder.isPending
                          }
                          onClick={() => move(row.id, 1)}
                        >
                          ↓
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            className="btn-ghost px-2 py-1 text-rose-600"
                            onClick={() => setToDelete(row)}
                          >
                            Удалить
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {createOpen && (
        <DeliveryFormModal
          couriers={couriers.data ?? []}
          onClose={() => setCreateOpen(false)}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить рейс?"
        message={`Рейс по заказу №${toDelete?.deal.number} будет удалён без возможности восстановить.`}
        confirmLabel="Удалить"
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removeDelivery.mutateAsync(toDelete.id);
            toast("Рейс удалён");
          } catch (e) {
            toast(
              e instanceof ApiError ? e.message : "Не удалось удалить",
              "error",
            );
          }
          setToDelete(null);
        }}
      />
    </div>
  );
}

/** Новый рейс: заказ ищем текстом — список заказов слишком большой для select без поиска. */
function DeliveryFormModal({
  couriers,
  onClose,
}: {
  couriers: { id: string; name: string }[];
  onClose: () => void;
}) {
  const save = useSaveDelivery();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dealQuery, setDealQuery] = useState("");
  const deals = useDeals({ search: dealQuery || undefined, limit: 30 });
  const [values, setValues] = useState<DeliveryInput>({
    dealId: "",
    kind: "DELIVERY",
    courierId: "",
    address: "",
    contact: "",
    plannedAt: "",
    cost: undefined,
    note: "",
  });

  const set = <K extends keyof DeliveryInput>(key: K, v: DeliveryInput[K]) =>
    setValues((prev) => ({ ...prev, [key]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = deliveryInput.safeParse(values);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    try {
      await save.mutateAsync({ data: parsed.data });
      toast("Рейс создан");
      onClose();
    } catch (err) {
      toast(
        err instanceof ApiError ? err.message : "Не удалось сохранить",
        "error",
      );
    }
  }

  return (
    <Modal open onClose={onClose} title="Новый рейс" size="lg">
      <form onSubmit={submit} className="space-y-4">
        <FormErrors errors={errors} />

        <div>
          <label className="label" htmlFor="d-deal-q">
            Заказ *
          </label>
          <input
            id="d-deal-q"
            className="input mb-2"
            placeholder="Поиск: номер, название, клиент…"
            value={dealQuery}
            onChange={(e) => setDealQuery(e.target.value)}
          />
          <select
            aria-label="Заказ"
            className="input"
            value={values.dealId}
            onChange={(e) => set("dealId", e.target.value)}
          >
            <option value="">— выберите заказ —</option>
            {(deals.data?.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                №{d.number} — {d.client?.name ?? "без клиента"} — {d.title}
              </option>
            ))}
          </select>
          <FieldError msg={errors.dealId} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="d-kind">
              Тип рейса
            </label>
            <select
              id="d-kind"
              className="input"
              value={values.kind}
              onChange={(e) => set("kind", e.target.value as DeliveryKind)}
            >
              {Object.entries(DELIVERY_KIND_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="d-courier">
              Курьер
            </label>
            <select
              id="d-courier"
              className="input"
              value={values.courierId ?? ""}
              onChange={(e) => set("courierId", e.target.value)}
            >
              <option value="">Без курьера</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="d-address">
            Адрес
          </label>
          <input
            id="d-address"
            className="input"
            placeholder="Куда ехать курьеру"
            value={values.address ?? ""}
            onChange={(e) => set("address", e.target.value)}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="d-contact">
              Контактный телефон
            </label>
            <input
              id="d-contact"
              className="input"
              placeholder="Если не указан — возьмём из карточки клиента"
              value={values.contact ?? ""}
              onChange={(e) => set("contact", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="d-planned">
              Дата и время
            </label>
            <input
              id="d-planned"
              type="datetime-local"
              className="input"
              value={values.plannedAt ?? ""}
              onChange={(e) => set("plannedAt", e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="d-cost">
              Стоимость доставки, ₽
            </label>
            <input
              id="d-cost"
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={values.cost ?? ""}
              onChange={(e) =>
                set(
                  "cost",
                  e.target.value === "" ? undefined : Number(e.target.value),
                )
              }
            />
            <FieldError msg={errors.cost} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="d-note">
            Примечание
          </label>
          <textarea
            id="d-note"
            className="input min-h-20"
            placeholder="Например: код домофона, этаж, особые указания"
            value={values.note ?? ""}
            onChange={(e) => set("note", e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={save.isPending}
          >
            {save.isPending ? "Сохранение…" : "Сохранить"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
