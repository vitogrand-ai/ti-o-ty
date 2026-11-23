import { useNavigate } from "@tanstack/react-router";
import { isMaster } from "@crmbase/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { useAuth } from "../lib/auth";
import { usePartners, useUsers } from "../lib/queries";
import { dateTime, money } from "../lib/format";

const report = (e: unknown) =>
  toast(e instanceof Error ? e.message : "Не удалось сохранить", "error");

export function WorkSchedule() {
  const users = useUsers();
  const qc = useQueryClient();
  const { user } = useAuth();
  const [employee, setEmployee] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const query = useQuery({
    queryKey: ["shifts"],
    queryFn: () =>
      api.get<
        {
          id: string;
          user: { name: string };
          startsAt: string;
          endsAt: string;
          note?: string;
        }[]
      >("/revision9/shifts"),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["shifts"] });
  const save = useMutation({
    mutationFn: () =>
      api.post("/revision9/shifts", {
        userId: employee,
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(end).toISOString(),
        note,
      }),
    onSuccess: () => {
      void refresh();
      setNote("");
    },
    onError: report,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/revision9/shifts/${id}`),
    onSuccess: () => void refresh(),
    onError: report,
  });
  const canEdit = user?.role === "ADMIN" || user?.role === "DIRECTOR";
  return (
    <section className="mt-6 border-t border-sand-200 pt-5">
      <h2 className="text-lg font-semibold">График работы</h2>
      <p className="mb-3 text-sm text-ink-900/60">
        Время в часовом поясе этого устройства. Пересечения смен запрещены.
      </p>
      {canEdit && (
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label className="label">
            Сотрудник
            <select
              required
              className="input"
              value={employee}
              onChange={(e) => setEmployee(e.target.value)}
            >
              <option value="">Выберите</option>
              {users.data
                ?.filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="label">
            Начало
            <input
              required
              className="input"
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="label">
            Окончание
            <input
              required
              className="input"
              type="datetime-local"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          <label className="label">
            Комментарий
            <input
              className="input"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="btn-primary"
            disabled={save.isPending}
          >
            Добавить смену
          </button>
        </form>
      )}
      {query.isLoading && <p role="status">Загружаем смены…</p>}
      {query.isError && (
        <button
          type="button"
          className="btn-outline"
          onClick={() => void query.refetch()}
        >
          Повторить загрузку смен
        </button>
      )}
      {query.data?.length === 0 && <p>Смены пока не назначены.</p>}
      {query.data?.map((s) => (
        <div
          key={s.id}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-100 py-2 text-sm"
        >
          <span>
            <strong>{s.user.name}</strong> · {dateTime(s.startsAt)} —{" "}
            {dateTime(s.endsAt)}
            {s.note && ` · ${s.note}`}
          </span>
          {canEdit && (
            <button
              type="button"
              className="btn-ghost"
              disabled={remove.isPending}
              onClick={() => remove.mutate(s.id)}
            >
              Удалить смену
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

export function ClientVip({ clientId }: { clientId: string }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["client-vip", clientId],
    queryFn: () =>
      api.get<{ isVip: boolean; paid: number; vipOverride: boolean | null }>(
        `/revision9/clients/${clientId}/vip`,
      ),
  });
  const save = useMutation({
    mutationFn: (value: boolean | null) =>
      api.patch(`/revision9/clients/${clientId}/vip`, { value }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["client-vip", clientId] });
      void qc.invalidateQueries({ queryKey: ["clients"] });
    },
    onError: report,
  });
  if (!q.data)
    return q.isError ? <p role="alert">Не удалось проверить VIP</p> : null;
  const canEdit = ["ADMIN", "DIRECTOR", "MANAGER"].includes(user?.role ?? "");
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <strong>{q.data.isVip ? "VIP-клиент" : "Обычный клиент"}</strong>
      <span>Оплачено деньгами: {money(q.data.paid)} · VIP от 30 000 ₽</span>
      {canEdit && (
        <label>
          Правило VIP{" "}
          <select
            className="input"
            disabled={save.isPending}
            value={
              q.data.vipOverride === null ? "auto" : String(q.data.vipOverride)
            }
            onChange={(e) =>
              save.mutate(
                e.target.value === "auto" ? null : e.target.value === "true",
              )
            }
          >
            <option value="auto">Автоматически</option>
            <option value="true">Назначить вручную</option>
            <option value="false">Снять вручную</option>
          </select>
        </label>
      )}
    </div>
  );
}

type Allocation = {
  id: string;
  workshopName: string;
  amount: number;
  receivedAt: string;
  finishedAt: string | null;
  note?: string;
};
export function WorkshopCosts({ dealId }: { dealId: string }) {
  const { user } = useAuth();
  const canEdit = ["ADMIN", "DIRECTOR", "MANAGER"].includes(user?.role ?? "");
  const qc = useQueryClient();
  const partners = usePartners("WORKSHOP");
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState("0");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [cost, setCost] = useState("");
  const q = useQuery({
    queryKey: ["workshop-costs", dealId],
    queryFn: () =>
      api.get<Allocation[]>(`/revision9/deals/${dealId}/workshops`),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["workshop-costs", dealId] });
    void qc.invalidateQueries({ queryKey: ["deals"] });
    void qc.invalidateQueries({ queryKey: ["deal", dealId] });
    void qc.invalidateQueries({ queryKey: ["partners"] });
  };
  const transfer = useMutation({
    mutationFn: () =>
      api.post(`/revision9/deals/${dealId}/transfer`, {
        partnerId: target,
        amount: Number(amount),
        note,
      }),
    onSuccess: () => {
      refresh();
      setTarget("");
      setNote("");
      toast("Заказ передан. Прежние затраты сохранены");
    },
    onError: report,
  });
  const change = useMutation({
    mutationFn: () =>
      api.patch(`/revision9/workshops/${editing}/cost`, {
        amount: Number(cost),
      }),
    onSuccess: () => {
      refresh();
      setEditing(null);
    },
    onError: report,
  });
  return (
    <section className="border-t border-sand-200 pt-4">
      <h3 className="font-semibold">Цехи и затраты</h3>
      {q.isError && (
        <button
          type="button"
          className="btn-outline"
          onClick={() => void q.refetch()}
        >
          Повторить загрузку затрат
        </button>
      )}
      {q.data?.length === 0 && (
        <p className="my-2 text-sm text-ink-900/60">
          До первой передачи затраты хранятся в поле «Сумма подрядчика».
        </p>
      )}
      {q.data?.map((a) => (
        <div key={a.id} className="border-b border-sand-100 py-2 text-sm">
          <p>
            <strong>{a.workshopName}</strong> · {money(a.amount)} ·{" "}
            {a.finishedAt ? "Работа завершена" : "Текущий цех"}
          </p>
          <p>
            {dateTime(a.receivedAt)}
            {a.note && ` · ${a.note}`}
          </p>
          {canEdit &&
            (editing === a.id ? (
              <form
                className="mt-2 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  change.mutate();
                }}
              >
                <input
                  aria-label="Затраты цеха"
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  className="input max-w-40"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn-outline"
                  disabled={change.isPending}
                >
                  Сохранить затраты
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setEditing(null)}
                >
                  Отмена
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setEditing(a.id);
                  setCost(String(a.amount));
                }}
              >
                Изменить затраты
              </button>
            ))}
        </div>
      ))}
      {canEdit && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            transfer.mutate();
          }}
        >
          <label className="label">
            Передать в цех
            <select
              required
              className="input"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Выберите цех</option>
              {partners.data
                ?.filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="label">
            Затраты нового цеха
            <input
              required
              className="input max-w-40"
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="label">
            Примечание
            <input
              className="input"
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="btn-outline"
            disabled={transfer.isPending}
          >
            Передать заказ
          </button>
        </form>
      )}
    </section>
  );
}

export function StaffAlerts() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["staff-alerts"],
    queryFn: () =>
      api.get<
        { id: string; title: string; text: string; dealId: string | null }[]
      >("/revision9/notifications"),
    refetchInterval: 10000,
  });
  const read = useMutation({
    mutationFn: (id: string) =>
      api.patch(`/revision9/notifications/${id}/read`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["staff-alerts"] }),
    onError: report,
  });
  return (
    <div className="relative">
      <button
        type="button"
        className="btn-outline text-xs"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        События{q.data?.length ? `: ${q.data.length}` : ""}
      </button>
      {open && (
        <div className="fixed left-3 right-3 top-16 z-50 max-h-[70dvh] overflow-y-auto rounded-xl border border-sand-200 bg-white p-4 text-ink-900 shadow-lg sm:absolute sm:left-0 sm:right-auto sm:top-full sm:w-80">
          <h3 className="font-semibold">События сотрудников</h3>
          {q.isError && (
            <button type="button" onClick={() => void q.refetch()}>
              Повторить загрузку
            </button>
          )}
          {q.data?.length === 0 && (
            <p className="py-3 text-sm">Новых событий нет.</p>
          )}
          {q.data?.map((n) => (
            <div key={n.id} className="border-b border-sand-200 py-3">
              <strong className="text-sm">{n.title}</strong>
              <p className="whitespace-pre-wrap break-words text-sm">
                {n.text}
              </p>
              {n.dealId && (
                <button
                  type="button"
                  className="btn-outline mt-2"
                  onClick={() => {
                    setOpen(false);
                    void navigate({
                      to: isMaster(user?.role) ? "/workshop" : "/deals",
                      search: { open: n.dealId! },
                    });
                  }}
                >
                  Открыть заказ
                </button>
              )}
              <button
                type="button"
                className="btn-ghost"
                disabled={read.isPending}
                onClick={() => read.mutate(n.id)}
              >
                Прочитано
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
