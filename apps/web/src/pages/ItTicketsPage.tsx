import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  IT_CATEGORIES,
  IT_PRIORITIES,
  IT_STATUSES,
  IT_MAX_IMAGES,
  IT_MAX_IMAGE_BYTES,
  IT_RUNNABLE_STATUSES,
  IT_ACTIVE_STATUSES,
  IT_AI_MODELS,
  IT_DEFAULT_AI_MODEL,
  itAiModelLabel,
  itTicketInput,
  type ItAiModel,
  type ItAttachment,
  type ItTicket,
  type ItTicketInput,
} from "@crmbase/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { toast } from "../lib/toast";
import { Modal } from "../components/Modal";
import { ErrorState, Loading, PageHeader } from "../components/ui";

const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось выполнить действие";
const emptyDraft: ItTicketInput = {
  title: "",
  category: "BUG",
  section: "",
  description: "",
  expectedResult: "",
  priority: "NORMAL",
};

function Status({ status }: { status: ItTicket["status"] }) {
  const color =
    status === "DONE"
      ? "bg-emerald-50 text-emerald-800"
      : status === "FAILED" || status === "REJECTED"
        ? "bg-rose-50 text-rose-800"
        : status === "NEW" || status === "NEEDS_INFO"
          ? "bg-amber-50 text-amber-900"
          : "bg-brand-50 text-brand-800";
  return <span className={`badge ${color}`}>{IT_STATUSES[status]}</span>;
}

export function ItTicketsPage() {
  const { user } = useAuth();
  const admin = user?.role === "ADMIN";
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { open } = useSearch({ from: "/it-tickets" });
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const list = useQuery({
    queryKey: ["it-tickets", user?.id, status, page],
    queryFn: () =>
      api.get<{ items: ItTicket[]; total: number }>(
        `/it-tickets?page=${page}${status ? `&status=${status}` : ""}`,
      ),
    refetchInterval: 15000,
  });
  const detail = useQuery({
    queryKey: ["it-ticket", user?.id, open],
    queryFn: () => api.get<ItTicket>(`/it-tickets/${open}`),
    enabled: !!open,
    refetchInterval: 12000,
  });
  const config = useQuery({
    queryKey: ["it-config", user?.id],
    queryFn: () =>
      api.get<{ configured: boolean; canPublish: boolean }>(
        "/it-tickets/config",
      ),
    enabled: admin,
  });
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["it-tickets"] }),
      qc.invalidateQueries({ queryKey: ["it-ticket"] }),
    ]);
  };
  const select = (id?: string) => {
    setEditing(false);
    void navigate({ to: "/it-tickets", search: { open: id } });
  };

  return (
    <div>
      <PageHeader
        title="IT-заявки"
        subtitle={
          admin
            ? "Проверьте обращение сотрудника и передайте согласованное задание ИИ"
            : "Сообщите об ошибке или предложите улучшение CRM"
        }
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setCreating(true)}
          >
            Создать заявку
          </button>
        }
      />
      {open ? (
        <>
          <button
            type="button"
            className="btn-ghost mb-4"
            onClick={() => select()}
          >
            ← Все заявки
          </button>
          {detail.isError ? (
            <ErrorState onRetry={() => detail.refetch()} />
          ) : !detail.data ? (
            <Loading />
          ) : (
            <TicketDetail
              key={`${detail.data.id}:${detail.data.revision}`}
              ticket={detail.data}
              admin={admin}
              own={detail.data.author.id === user?.id}
              configured={!!config.data?.configured}
              canPublish={!!config.data?.canPublish}
              refresh={refresh}
              onEdit={() => setEditing(true)}
            />
          )}
        </>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-3 text-sm font-medium">
              Статус
              <select
                className="input w-auto"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Все статусы</option>
                {Object.entries(IT_STATUSES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-sm text-ink-900/70">
              {admin ? "Все сотрудники" : "Только ваши заявки"} ·{" "}
              {list.data?.total ?? 0}
            </p>
          </div>
          {list.isError ? (
            <ErrorState onRetry={() => list.refetch()} />
          ) : list.isLoading ? (
            <Loading />
          ) : !list.data?.items.length ? (
            <div className="card px-6 py-14 text-center">
              <h2 className="text-xl font-semibold">
                {status
                  ? "Заявок с таким статусом нет"
                  : "Здесь будут ваши обращения в IT"}
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-ink-900/70">
                Опишите проблему и приложите скриншоты. Администратор проверит
                заявку перед запуском ИИ.
              </p>
              {!status && (
                <button
                  type="button"
                  className="btn-primary mt-6"
                  onClick={() => setCreating(true)}
                >
                  Создать первую заявку
                </button>
              )}
            </div>
          ) : (
            <div className="card overflow-hidden">
              <div className="hidden grid-cols-[minmax(0,1fr)_11rem_10rem] gap-4 border-b border-sand-200 bg-sand-50 px-5 py-3 text-xs font-semibold uppercase text-ink-900/70 md:grid">
                <span>Обращение</span>
                <span>Статус</span>
                <span>Автор и дата</span>
              </div>
              {list.data.items.map((ticket) => (
                <button
                  type="button"
                  key={ticket.id}
                  className="grid w-full gap-3 border-b border-sand-200 px-5 py-4 text-left transition-colors last:border-0 hover:bg-sand-50 focus-visible:outline-brand-500 md:grid-cols-[minmax(0,1fr)_11rem_10rem] md:items-center"
                  onClick={() => select(ticket.id)}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-sm tabular-nums text-ink-900/70">
                        #{ticket.number}
                      </span>
                      <span className="break-words font-semibold">
                        {ticket.title}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-ink-900/70">
                      {IT_CATEGORIES[ticket.category]} · {ticket.section}
                      {ticket.priority !== "NORMAL"
                        ? ` · ${IT_PRIORITIES[ticket.priority]}`
                        : ""}
                    </p>
                  </div>
                  <div>
                    <Status status={ticket.status} />
                  </div>
                  <div className="text-sm text-ink-900/70">
                    <p>{ticket.author.name}</p>
                    <time dateTime={ticket.createdAt}>
                      {date(ticket.createdAt)}
                    </time>
                  </div>
                </button>
              ))}
            </div>
          )}
          {(list.data?.total ?? 0) > 30 && (
            <div className="mt-5 flex items-center justify-end gap-4">
              <button
                type="button"
                className="btn-ghost"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Назад
              </button>
              <span className="text-sm">Страница {page}</span>
              <button
                type="button"
                className="btn-ghost"
                disabled={page * 30 >= (list.data?.total ?? 0)}
                onClick={() => setPage(page + 1)}
              >
                Далее
              </button>
            </div>
          )}
        </>
      )}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Новая IT-заявка"
        size="lg"
      >
        {creating && (
          <TicketForm
            onSaved={async (id) => {
              setCreating(false);
              await refresh();
              select(id);
            }}
            onCancel={() => setCreating(false)}
          />
        )}
      </Modal>
      <Modal
        open={editing && !!detail.data}
        onClose={() => setEditing(false)}
        title="Уточнить заявку"
        size="lg"
      >
        {editing && detail.data && (
          <TicketForm
            initial={detail.data}
            onSaved={async () => {
              setEditing(false);
              await refresh();
            }}
            onCancel={() => setEditing(false)}
          />
        )}
      </Modal>
    </div>
  );
}

function TicketForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: ItTicket;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<ItTicketInput>(
    initial
      ? {
          title: initial.title,
          category: initial.category,
          section: initial.section,
          description: initial.description,
          expectedResult: initial.expectedResult,
          priority: initial.priority,
        }
      : emptyDraft,
  );
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: async () => {
      const parsed = itTicketInput.safeParse(draft);
      if (!parsed.success)
        throw new Error(
          "Укажите тему от 5 символов, раздел и описание от 10 символов.",
        );
      if (initial) {
        await api.put(`/it-tickets/${initial.id}`, {
          ...parsed.data,
          revision: initial.revision,
        });
        return initial.id;
      }
      const form = new FormData();
      form.set("input", JSON.stringify(parsed.data));
      for (const file of files) form.append("files", file);
      const ticket = await api.upload<ItTicket>("/it-tickets", form);
      return ticket.id;
    },
    onSuccess: (id) => {
      toast(
        initial ? "Заявка отправлена на повторную проверку" : "Заявка создана",
      );
      onSaved(id);
    },
    onError: (e) => setError(message(e)),
  });
  const field = <K extends keyof ItTicketInput>(
    key: K,
    value: ItTicketInput[K],
  ) => setDraft((d) => ({ ...d, [key]: value }));
  const addFiles = (incoming: File[]) => {
    if (files.length + incoming.length > IT_MAX_IMAGES) {
      setError("Можно приложить до 5 скриншотов.");
      return;
    }
    if (
      incoming.some(
        (f) =>
          !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
          f.size > IT_MAX_IMAGE_BYTES,
      )
    ) {
      setError("Выберите PNG, JPEG или WebP. Каждый файл — до 5 МБ.");
      return;
    }
    setError("");
    setFiles((current) => [...current, ...incoming]);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    mutation.mutate();
  };
  return (
    <form
      onSubmit={submit}
      className="space-y-5"
      onPaste={(e) => {
        if (initial) return;
        const images = Array.from(e.clipboardData.files).filter((f) =>
          f.type.startsWith("image/"),
        );
        if (images.length) {
          e.preventDefault();
          addFiles(images);
        }
      }}
    >
      <label className="block text-sm font-medium">
        Тема
        <input
          className="input mt-1 w-full"
          value={draft.title}
          onChange={(e) => field("title", e.target.value)}
          required
          minLength={5}
          maxLength={160}
          placeholder="Например: не сохраняется телефон клиента"
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          Категория
          <select
            className="input mt-1 w-full"
            value={draft.category}
            onChange={(e) =>
              field("category", e.target.value as ItTicketInput["category"])
            }
          >
            {Object.entries(IT_CATEGORIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          Влияние на работу
          <select
            className="input mt-1 w-full"
            value={draft.priority}
            onChange={(e) =>
              field("priority", e.target.value as ItTicketInput["priority"])
            }
          >
            {Object.entries(IT_PRIORITIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-sm font-medium">
        Раздел CRM
        <input
          className="input mt-1 w-full"
          value={draft.section}
          onChange={(e) => field("section", e.target.value)}
          required
          minLength={2}
          maxLength={100}
          placeholder="Например: Клиенты"
        />
      </label>
      <label className="block text-sm font-medium">
        Описание
        <textarea
          className="input mt-1 min-h-32 w-full"
          value={draft.description}
          onChange={(e) => field("description", e.target.value)}
          required
          minLength={10}
          maxLength={12000}
          placeholder="Что вы делали? Что произошло? Как повторить проблему?"
        />
      </label>
      <label className="block text-sm font-medium">
        Ожидаемый результат
        <textarea
          className="input mt-1 min-h-20 w-full"
          value={draft.expectedResult}
          onChange={(e) => field("expectedResult", e.target.value)}
          maxLength={4000}
          placeholder="Как должно работать после исправления?"
        />
      </label>
      {!initial && (
        <div>
          <label className="block rounded-xl text-sm font-medium focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2">
            <span className="btn-ghost cursor-pointer">Выбрать скриншоты</span>
            <input
              aria-label="Скриншоты"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="sr-only"
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
          <p className="mt-2 text-sm text-ink-900/70">
            До 5 файлов по 5 МБ. Можно вставить скриншот из буфера обмена.
          </p>
          {files.map((f, i) => (
            <div
              className="mt-2 flex items-center justify-between gap-3 text-sm"
              key={`${f.name}-${i}`}
            >
              <span className="min-w-0 break-all">{f.name}</span>
              <button
                type="button"
                className="btn-ghost shrink-0"
                onClick={() =>
                  setFiles(files.filter((_, index) => index !== i))
                }
                aria-label={`Убрать ${f.name}`}
              >
                Убрать
              </button>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-800">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="btn-ghost"
          disabled={mutation.isPending}
          onClick={onCancel}
        >
          Отмена
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={mutation.isPending}
        >
          {mutation.isPending
            ? "Сохраняем…"
            : initial
              ? "Отправить на проверку"
              : "Создать заявку"}
        </button>
      </div>
    </form>
  );
}

function Screenshot({
  ticketId,
  attachment,
}: {
  ticketId: string;
  attachment: ItAttachment;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    setError(false);
    api
      .getBlob(
        `/it-tickets/${ticketId}/attachments/${attachment.id}?retry=${attempt}`,
      )
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [ticketId, attachment.id, attempt]);
  return (
    <div className="min-w-0">
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block rounded-lg border border-sand-200 focus-visible:outline-brand-500"
        >
          <img
            src={url}
            alt={attachment.name}
            className="h-32 w-full rounded-lg object-contain"
          />
        </a>
      ) : error ? (
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setAttempt(attempt + 1)}
        >
          Повторить загрузку
        </button>
      ) : (
        <p className="py-10 text-sm text-ink-900/70">Загружаем скриншот…</p>
      )}
      <p className="mt-2 break-all text-xs text-ink-900/70">
        {attachment.name}
      </p>
    </div>
  );
}

function TicketDetail({
  ticket,
  admin,
  own,
  configured,
  canPublish,
  refresh,
  onEdit,
}: {
  ticket: ItTicket;
  admin: boolean;
  own: boolean;
  configured: boolean;
  canPublish: boolean;
  refresh: () => Promise<void>;
  onEdit: () => void;
}) {
  const [task, setTask] = useState("");
  const [model, setModel] = useState<ItAiModel>(IT_DEFAULT_AI_MODEL);
  const [checked, setChecked] = useState(false);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: async ({ path, body }: { path: string; body: unknown }) =>
      api.post(`/it-tickets/${ticket.id}/${path}`, body),
    onSuccess: async (_, variables) => {
      setError("");
      if (variables.path === "comments") setComment("");
      if (variables.path === "launch") {
        setChecked(false);
        toast(`Задание передано: ${itAiModelLabel(model)}`);
      }
      await refresh();
    },
    onError: async (e) => {
      setError(message(e));
      await refresh();
    },
  });
  const active = IT_ACTIVE_STATUSES.includes(ticket.status);
  const action = (path: string, body: unknown) => {
    setError("");
    mutation.mutate({ path, body });
  };
  const decision = (status: "NEW" | "NEEDS_INFO" | "REJECTED" | "DONE") =>
    action("decision", { revision: ticket.revision, status, message: note });
  const latestRun = ticket.runs?.[0];
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(22rem,1fr)]">
      <section
        className="card min-w-0 p-5 sm:p-7"
        aria-label="Обращение сотрудника"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm tabular-nums text-ink-900/70">
            Заявка #{ticket.number} · {date(ticket.createdAt)}
          </span>
          <Status status={ticket.status} />
        </div>
        <h2 className="mt-5 break-words text-2xl font-semibold">
          {ticket.title}
        </h2>
        <p className="mt-3 text-sm text-ink-900/70">
          {ticket.author.name} · {IT_CATEGORIES[ticket.category]} ·{" "}
          {ticket.section}
        </p>
        <p className="mt-1 text-sm text-ink-900/70">
          {IT_PRIORITIES[ticket.priority]}
        </p>
        <h3 className="mt-7 font-semibold">Описание</h3>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">
          {ticket.description}
        </p>
        {ticket.expectedResult && (
          <>
            <h3 className="mt-6 font-semibold">Ожидаемый результат</h3>
            <p className="mt-3 whitespace-pre-wrap break-words text-sm">
              {ticket.expectedResult}
            </p>
          </>
        )}
        {ticket.attachments.length > 0 && (
          <>
            <h3 className="mt-6 font-semibold">Скриншоты</h3>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {ticket.attachments.map((a) => (
                <Screenshot key={a.id} ticketId={ticket.id} attachment={a} />
              ))}
            </div>
          </>
        )}
        {own && ["NEW", "NEEDS_INFO"].includes(ticket.status) && (
          <button type="button" className="btn-ghost mt-5" onClick={onEdit}>
            Уточнить описание
          </button>
        )}
        {ticket.resolution && (
          <div className="mt-6 rounded-xl bg-sand-100 p-4">
            <h3 className="font-semibold">Ответ администратора</h3>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">
              {ticket.resolution}
            </p>
          </div>
        )}
        <h3 className="mt-8 font-semibold">Обсуждение</h3>
        <div className="mt-3 space-y-4">
          {ticket.comments?.length ? (
            ticket.comments.map((c) => (
              <div key={c.id} className="border-t border-sand-200 pt-3">
                <p className="text-xs text-ink-900/70">
                  {c.authorName} · {date(c.createdAt)}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">
                  {c.text}
                </p>
              </div>
            ))
          ) : (
            <p className="text-sm text-ink-900/70">Комментариев пока нет.</p>
          )}
        </div>
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            action("comments", { text: comment });
          }}
        >
          <label className="block text-sm font-medium">
            Комментарий
            <textarea
              className="input mt-2 min-h-20 w-full"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              required
              maxLength={4000}
            />
          </label>
          <button
            type="submit"
            className="btn-ghost mt-2"
            disabled={mutation.isPending || !comment.trim()}
          >
            Отправить комментарий
          </button>
        </form>
        {!admin && error && (
          <p role="alert" className="mt-3 text-sm text-rose-800">
            {error}
          </p>
        )}
      </section>
      {admin && (
        <section
          className="min-w-0 space-y-6"
          aria-label="Решение администратора"
        >
          <div className="card p-5 sm:p-7">
            <h2 className="text-xl font-semibold">Задание для ИИ</h2>
            <p className="mt-3 text-sm text-ink-900/70">
              Вы определяете, что нужно изменить. ИИ получит это задание и
              снимок материалов заявки. Новые комментарии не меняют задание.
            </p>
            {!configured && (
              <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                Исполнитель ИИ ещё не подключён. Заявки и обсуждение уже
                доступны. Администратору сервера нужно запустить исполнитель и
                войти в Codex через подписку ChatGPT.
              </p>
            )}
            {active ? (
              <p
                role="status"
                className="mt-5 rounded-xl bg-brand-50 p-4 text-sm text-brand-900"
              >
                {ticket.status === "QUEUED"
                  ? "Задание ожидает запуска Codex на сервере."
                  : ticket.status === "PR_PENDING"
                    ? "Создаём отдельную ветку и запрос на включение принятого исправления."
                    : `${itAiModelLabel(latestRun?.model)} готовит исправление в отдельной среде.`}{" "}
                Статус обновится автоматически. Рабочая CRM не изменяется.
              </p>
            ) : !IT_RUNNABLE_STATUSES.includes(ticket.status) ? (
              <p className="mt-5 text-sm text-ink-900/70">
                Заявка закрыта. Для нового запуска верните её на проверку.
              </p>
            ) : (
              <>
                <label className="mt-5 block text-sm font-medium">
                  Что должен выполнить ИИ
                  <textarea
                    className="input mt-2 min-h-40 w-full"
                    value={task}
                    onChange={(e) => setTask(e.target.value)}
                    maxLength={16000}
                    placeholder="Опишите нужное изменение, ограничения и способ проверки результата."
                  />
                </label>
                <label className="mt-4 block text-sm font-medium">
                  Модель
                  <select
                    className="input mt-2 w-full"
                    value={model}
                    onChange={(e) => setModel(e.target.value as ItAiModel)}
                  >
                    {Object.entries(IT_AI_MODELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label} — {v.hint}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mt-4 flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-brand-500"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                  />
                  <span>
                    Я проверил описание и все скриншоты. Разрешаю выполнить
                    только задание выше.
                  </span>
                </label>
                <button
                  type="button"
                  className="btn-primary mt-5 w-full"
                  disabled={
                    mutation.isPending ||
                    !configured ||
                    !checked ||
                    task.trim().length < 10 ||
                    !IT_RUNNABLE_STATUSES.includes(ticket.status)
                  }
                  onClick={() =>
                    action("launch", { revision: ticket.revision, task, model })
                  }
                >
                  {mutation.isPending ? "Отправляем…" : "Передать ИИ"}
                </button>
              </>
            )}
          </div>
          {latestRun && (
            <div className="card min-w-0 p-5 sm:p-7">
              <h2 className="text-xl font-semibold">Результат ИИ</h2>
              <p className="mt-2 text-xs tabular-nums text-ink-900/70">
                Запуск {date(latestRun.createdAt)} ·{" "}
                {itAiModelLabel(latestRun.model)} · версия{" "}
                {latestRun.baseCommit.slice(0, 8)}
              </p>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-medium">
                  Согласованное задание
                </summary>
                <p className="mt-2 whitespace-pre-wrap break-words">
                  {latestRun.task}
                </p>
              </details>
              {latestRun.summary && (
                <pre className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-sm">
                  {latestRun.summary}
                </pre>
              )}
              {latestRun.checks.length > 0 && (
                <ul className="mt-4 space-y-2 text-sm">
                  {latestRun.checks.map((check, i) => (
                    <li
                      key={i}
                      className={
                        check.passed ? "text-emerald-800" : "text-rose-800"
                      }
                    >
                      <strong>
                        {check.name}:{" "}
                        {check.passed ? "пройдена" : "не пройдена"}
                      </strong>
                      <p className="break-words">{check.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
              {latestRun.patch && (
                <button
                  type="button"
                  className="btn-ghost mt-4"
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([latestRun.patch ?? ""], {
                        type: "text/plain;charset=utf-8",
                      }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = `it-${ticket.number}.patch`;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  Скачать изменения кода
                </button>
              )}
              {latestRun.reviewStatus === "ACCEPTED" ? (
                <p className="mt-4 text-sm text-emerald-800">
                  Исправление принято. Скачайте изменения кода для отдельной
                  публикации.
                </p>
              ) : latestRun.pullRequestUrl ? (
                <a
                  className="btn-primary mt-4"
                  href={latestRun.pullRequestUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Открыть исправление в GitHub
                </a>
              ) : (
                latestRun.status === "SUCCEEDED" &&
                latestRun.checks.length > 0 &&
                latestRun.checks.every((check) => check.passed) &&
                ticket.status === "REVIEW" &&
                latestRun.patch && (
                  <div className="mt-4">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={mutation.isPending}
                      onClick={() =>
                        action(`runs/${latestRun.id}/accept`, {
                          revision: ticket.revision,
                        })
                      }
                    >
                      Принять исправление
                    </button>
                    <p className="mt-2 text-sm text-ink-900/70">
                      {canPublish
                        ? "Кнопка создаст запрос на включение изменений в GitHub. После его проверки можно опубликовать новую версию CRM."
                        : "Кнопка сохранит принятие результата. Изменения кода можно скачать и опубликовать отдельно."}
                    </p>
                    {latestRun.reviewStatus === "FAILED" && (
                      <p className="mt-2 text-sm text-rose-800">
                        Не удалось создать запрос. Проверьте журнал GitHub
                        Actions и повторите попытку.
                      </p>
                    )}
                  </div>
                )
              )}
              <p className="mt-4 text-sm text-ink-900/70">
                Изменения требуют проверки и отдельной публикации. Готовый отчёт
                ИИ сам по себе не означает, что ошибка устранена.
              </p>
              {(ticket.runs?.length ?? 0) > 1 && (
                <details className="mt-5 text-sm">
                  <summary className="cursor-pointer font-medium">
                    Предыдущие запуски ({ticket.runs!.length - 1})
                  </summary>
                  {ticket.runs!.slice(1).map((run) => (
                    <div
                      key={run.id}
                      className="mt-3 border-t border-sand-200 pt-3"
                    >
                      <p className="font-medium">{date(run.createdAt)}</p>
                      <p className="mt-2 whitespace-pre-wrap break-words">
                        {run.summary || run.status}
                      </p>
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
          {!active && (
            <div className="card p-5 sm:p-7">
              <h2 className="text-xl font-semibold">Решение по заявке</h2>
              <label className="mt-4 block text-sm font-medium">
                Ответ сотруднику
                <textarea
                  className="input mt-2 min-h-24 w-full"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={4000}
                  placeholder="Что нужно уточнить или какой результат вы проверили?"
                />
              </label>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={mutation.isPending || note.trim().length < 5}
                  onClick={() => decision("NEEDS_INFO")}
                >
                  Запросить уточнение
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={mutation.isPending || note.trim().length < 5}
                  onClick={() => decision("REJECTED")}
                >
                  Отклонить
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={mutation.isPending || note.trim().length < 5}
                  onClick={() => decision("DONE")}
                >
                  Отметить решённой
                </button>
                {["DONE", "REJECTED"].includes(ticket.status) && (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={mutation.isPending || note.trim().length < 5}
                    onClick={() => decision("NEW")}
                  >
                    Вернуть на проверку
                  </button>
                )}
              </div>
              <p className="mt-3 text-sm text-ink-900/70">
                Закрывайте заявку после проверки результата. Эта кнопка не
                публикует код.
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-rose-800">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
