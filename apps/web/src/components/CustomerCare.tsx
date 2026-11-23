import {
  CARE_DEFAULTS,
  CARE_TEMPLATES,
  type CareSettings,
  hasCarePlaceholders,
} from "@crmbase/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { usePipelines, useUsers } from "../lib/queries";
import { toast } from "../lib/toast";

type Template = { code: string; title: string; text: string };
type CareTask = { id: string; title: string; dueDate: string | null };

export function CareTemplates({
  conversationId,
  dealId,
  onSelect,
}: {
  conversationId?: string;
  dealId?: string;
  onSelect: (text: string) => void;
}) {
  const q = useQuery({
    queryKey: ["care-templates", conversationId, dealId],
    queryFn: () =>
      api.get<Template[]>(
        `/customer-care/templates?${new URLSearchParams({ ...(conversationId ? { conversationId } : {}), ...(dealId ? { dealId } : {}) })}`,
      ),
  });
  return (
    <label className="mb-2 block text-xs text-ink-900/60">
      Шаблон сообщения
      <select
        className="input mt-1"
        value=""
        onChange={(e) => {
          const t = q.data?.find((t) => t.code === e.target.value);
          if (t) onSelect(t.text);
        }}
      >
        <option value="">Выберите шаблон и проверьте текст</option>
        {(q.data ?? []).map((t) => (
          <option key={t.code} value={t.code}>
            {t.title}
          </option>
        ))}
      </select>
      {q.isError && (
        <span className="text-red-700">Не удалось загрузить шаблоны</span>
      )}
    </label>
  );
}

export function CareTasks({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["care-tasks", conversationId],
    queryFn: () =>
      api.get<CareTask[]>(
        `/customer-care/tasks?conversationId=${encodeURIComponent(conversationId)}`,
      ),
    refetchInterval: 30_000,
  });
  const done = useMutation({
    mutationFn: (id: string) => api.patch(`/tasks/${id}`, { done: true }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["care-tasks"] });
      void qc.invalidateQueries({ queryKey: ["inbox"] });
    },
    onError: (e) => toast(e.message, "error"),
  });
  if (!q.data?.length) return null;
  return (
    <div className="max-h-36 overflow-auto border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs">
      <strong>Следующие действия</strong>
      {q.data.map((t) => (
        <div key={t.id} className="mt-1 flex items-start justify-between gap-3">
          <span>
            {t.dueDate && new Date(t.dueDate) <= new Date() ? "● " : ""}
            {t.title}{" "}
            {t.dueDate
              ? `· ${new Date(t.dueDate).toLocaleDateString("ru-RU")}`
              : ""}
          </span>
          <button
            className="shrink-0 underline"
            type="button"
            disabled={done.isPending}
            onClick={() => done.mutate(t.id)}
          >
            Выполнено
          </button>
        </div>
      ))}
    </div>
  );
}

type Job = {
  id: string;
  event: string;
  status: string;
  dueAt: string;
  error: string | null;
  dealId: string | null;
  text: string | null;
};
type Survey = {
  id: string;
  dealId: string;
  recommendation: number | null;
  result: number | null;
  factor: string | null;
  comment: string | null;
  answeredAt: string | null;
};
const STATUS: Record<string, string> = {
  PENDING: "Ожидает",
  PROCESSING: "Проверить доставку",
  SENT: "Отправлено",
  DONE: "Выполнено",
  FAILED: "Ошибка — нужна проверка",
  CANCELLED: "Отменено",
};
export function CustomerCareEditor() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["care-settings"],
    queryFn: () => api.get<CareSettings>("/customer-care/settings"),
  });
  const jobs = useQuery({
    queryKey: ["care-jobs"],
    queryFn: () => api.get<Job[]>("/customer-care/jobs"),
    refetchInterval: 60_000,
  });
  const surveys = useQuery({
    queryKey: ["care-surveys"],
    queryFn: () => api.get<Survey[]>("/customer-care/surveys"),
  });
  const pipelines = usePipelines();
  const users = useUsers();
  const [v, setV] = useState<CareSettings>(CARE_DEFAULTS);
  const [selected, setSelected] = useState<string>(CARE_TEMPLATES[0].code);
  useEffect(() => {
    if (q.data) setV(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<CareSettings>("/customer-care/settings", v),
    onSuccess: (data) => {
      qc.setQueryData(["care-settings"], data);
      void qc.invalidateQueries({ queryKey: ["care-templates"] });
      toast("Правила заботы сохранены", "success");
    },
    onError: (e) => toast(e.message, "error"),
  });
  const retry = useMutation({
    mutationFn: (id: string) =>
      api.post(`/customer-care/jobs/${id}/retry`, { checkedDelivery: true }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["care-jobs"] });
    },
    onError: (e) => toast(e.message, "error"),
  });
  const [retryId, setRetryId] = useState<string>();
  const stages =
    pipelines.data?.flatMap((p) =>
      p.stages
        .filter((s) => s.kind === "OPEN" && !s.isJunk)
        .map((s) => ({ ...s, label: `${p.name} / ${s.name}` })),
    ) ?? [];
  const title = (code: string) =>
    CARE_TEMPLATES.find((t) => t.code === code)?.title ??
    {
      ASSESSMENT_WAIT: "Проверка перехода в ожидание",
      SCHEDULE_DEAL: "Планирование действий по заказу",
      NPS_SELECTION: "Выбор заказа для анкеты",
    }[code] ??
    code;
  return (
    <section className="rounded-2xl border border-sand-200 bg-white p-5">
      <h2 className="text-lg font-semibold">Забота о клиенте · 24 сценария</h2>
      <p className="my-2 text-sm text-ink-900/60">
        Сначала выберите этапы и ответственного. Проверьте ссылки и шаблоны.
        Новые события обрабатываются после включения; прежние заказы в рассылку
        не добавляются.
      </p>
      {q.isError && (
        <p className="text-red-700">Не удалось загрузить настройки</p>
      )}
      <div className="space-y-3">
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={v.enabled}
            onChange={(e) => setV({ ...v, enabled: e.target.checked })}
          />
          Создавать задачи и очередь сообщений
        </label>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={v.sendEnabled}
            onChange={(e) => setV({ ...v, sendEnabled: e.target.checked })}
          />
          Разрешить автоматическую отправку клиентам
        </label>
        <p className="text-xs text-amber-800">
          При включении этой системы прежняя автоматическая просьба об отзыве
          отключается. Галочка «Взять отзыв после выдачи» в заказе обязательна.
        </p>
        {(
          [
            ["acceptedStageId", "Заказ принят"],
            ["readyStageId", "Заказ готов к выдаче"],
            ["assessmentStageId", "Оценка работ"],
            ["waitingStageId", "Ждуны"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="block text-sm">
            {label}
            <select
              className="input mt-1"
              value={v[key]}
              onChange={(e) => setV({ ...v, [key]: e.target.value })}
            >
              <option value="">
                {key === "acceptedStageId"
                  ? "Этап начала выручки"
                  : "Не настроено"}
              </option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="block text-sm">
          Ответственный за общие задачи
          <select
            className="input mt-1"
            value={v.administratorId}
            onChange={(e) => setV({ ...v, administratorId: e.target.value })}
          >
            <option value="">Без назначения — общая очередь</option>
            {users.data
              ?.filter(
                (u) =>
                  u.active && ["ADMIN", "DIRECTOR", "MANAGER"].includes(u.role),
              )
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </label>
        <label className="block text-sm">
          Telegram-канал
          <input
            className="input mt-1"
            value={v.telegramUrl}
            onChange={(e) => setV({ ...v, telegramUrl: e.target.value })}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ["npsDays", "Анкета: дней после выдачи"],
              ["npsEvery", "Каждый N-й / доля 1 из N"],
              ["repeatBuyerDays", "Повторный контакт: купил, дней"],
              ["repeatLeadDays", "Повторный контакт: не купил, дней"],
              ["competitorDays", "Результат у другого, дней"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-xs">
              {label}
              <input
                className="input mt-1"
                type="number"
                min="1"
                value={v[key]}
                onChange={(e) => setV({ ...v, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <label className="block text-sm">
          Кому отправлять анкету
          <select
            className="input mt-1"
            value={v.npsMode}
            onChange={(e) =>
              setV({ ...v, npsMode: e.target.value as CareSettings["npsMode"] })
            }
          >
            <option value="ALL">Всем</option>
            <option value="EVERY_NTH">Каждому N-му по номеру заказа</option>
            <option value="RANDOM">Случайно: вероятность 1 из N</option>
          </select>
        </label>
        <details>
          <summary className="cursor-pointer font-medium">
            Тексты сообщений
          </summary>
          <select
            className="input my-2"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            {CARE_TEMPLATES.map((t) => (
              <option key={t.code} value={t.code}>
                {t.title}
              </option>
            ))}
          </select>
          <textarea
            className="input w-full"
            rows={7}
            value={
              v.templates[selected] ??
              CARE_TEMPLATES.find((t) => t.code === selected)?.text ??
              ""
            }
            onChange={(e) =>
              setV({
                ...v,
                templates: { ...v.templates, [selected]: e.target.value },
              })
            }
          />
          <p className="mt-1 text-xs text-ink-900/60">
            Данные в квадратных скобках администратор заполняет вручную.
            Автоматическое сообщение с незаполненными полями не отправляется.
          </p>
        </details>
        <button
          type="button"
          className="btn-primary"
          disabled={q.isLoading || q.isError || save.isPending}
          onClick={() => save.mutate()}
        >
          Сохранить правила
        </button>
        <details>
          <summary className="cursor-pointer font-medium">
            Журнал автоматизации
          </summary>
          <div className="max-h-80 overflow-auto text-xs">
            {jobs.isError && <p>Не удалось загрузить журнал</p>}
            {jobs.data?.map((j) => (
              <div key={j.id} className="my-2 rounded border p-2">
                <strong>{title(j.event)}</strong> ·{" "}
                {STATUS[j.status] ?? j.status}
                <br />
                {new Date(j.dueAt).toLocaleString("ru-RU")}
                {j.error && <p className="text-amber-800">{j.error}</p>}
                {j.text && <p className="mt-1">{j.text}</p>}
                {["FAILED", "PROCESSING"].includes(j.status) && (
                  <button
                    type="button"
                    className="mt-1 underline"
                    onClick={() => setRetryId(j.id)}
                  >
                    Проверить и повторить
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
        {retryId && (
          <div className="rounded bg-amber-50 p-3 text-sm">
            <p>
              Сначала проверьте историю отправки в самом канале. Повтор может
              продублировать доставленное сообщение.
            </p>
            <button
              className="btn-outline mt-2"
              type="button"
              disabled={retry.isPending}
              onClick={() => {
                retry.mutate(retryId);
                setRetryId(undefined);
              }}
            >
              Проверил: сообщения нет, повторить
            </button>
            <button
              className="ml-3 underline"
              type="button"
              onClick={() => setRetryId(undefined)}
            >
              Отмена
            </button>
          </div>
        )}
        <details>
          <summary className="cursor-pointer font-medium">
            Ответы на анкету качества
          </summary>
          {surveys.isError && <p>Не удалось загрузить ответы</p>}
          {surveys.data?.map((s) => (
            <div key={s.id} className="my-2 rounded border p-2 text-sm">
              {s.answeredAt
                ? `Рекомендация ${s.recommendation}/10 · Результат ${s.result}/5`
                : "Ответ ещё не получен"}
              <p>{s.comment}</p>
            </div>
          ))}
        </details>
      </div>
    </section>
  );
}

export { hasCarePlaceholders };

export function CarePreferences({
  conversationId,
}: {
  conversationId: string;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["care-preferences", conversationId],
    queryFn: () =>
      api.get<{ optOut: boolean }>(
        `/customer-care/preferences/${conversationId}`,
      ),
  });
  const save = useMutation({
    mutationFn: (optOut: boolean) =>
      api.put(`/customer-care/preferences/${conversationId}`, { optOut }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["care-preferences"] });
    },
    onError: (e) => toast(e.message, "error"),
  });
  return (
    <label className="mb-2 flex gap-2 text-xs">
      <input
        type="checkbox"
        disabled={!q.data || save.isPending}
        checked={q.data?.optOut ?? false}
        onChange={(e) => save.mutate(e.target.checked)}
      />
      Клиент просил не отправлять автоматические сообщения
    </label>
  );
}
