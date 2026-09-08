import { useState } from "react";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { date } from "../lib/format";
import {
  useDeleteTask,
  useSaveTask,
  useTasks,
  useUpdateTask,
  useUsers,
} from "../lib/queries";
import { useAuth } from "../lib/auth";

export function TasksPage() {
  const { user } = useAuth();
  const [showDone, setShowDone] = useState(false);
  const tasks = useTasks(showDone ? {} : { done: "false" });
  const users = useUsers();
  const addTask = useSaveTask();
  const updateTask = useUpdateTask();
  const removeTask = useDeleteTask();

  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [assigneeId, setAssigneeId] = useState("");

  const canAssign =
    user?.role === "ADMIN" ||
    user?.role === "DIRECTOR" ||
    user?.role === "MANAGER";

  return (
    <div>
      <PageHeader
        title="Задачи"
        subtitle="Напоминания по сделкам и клиентам"
        actions={
          <label className="flex items-center gap-2 text-sm text-ink-900/60">
            <input
              type="checkbox"
              checked={showDone}
              onChange={(e) => setShowDone(e.target.checked)}
            />
            показывать выполненные
          </label>
        }
      />

      {/* Быстрое добавление */}
      <div className="card mb-5 flex flex-wrap gap-2 p-4">
        <input
          aria-label="Новая задача"
          className="input min-w-56 flex-1"
          placeholder="Что нужно сделать…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          aria-label="Срок"
          type="date"
          className="input w-40"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
        {canAssign && (
          <select
            aria-label="Исполнитель"
            className="input w-48"
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">— исполнитель —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        )}
        <button
          type="button"
          className="btn-primary"
          disabled={addTask.isPending || title.trim().length < 2}
          onClick={async () => {
            await addTask.mutateAsync({
              title: title.trim(),
              ...(due ? { dueDate: new Date(due) } : {}),
              ...(assigneeId ? { assigneeId } : {}),
            } as never);
            setTitle("");
            setDue("");
          }}
        >
          Добавить
        </button>
      </div>

      {tasks.isLoading ? (
        <Loading />
      ) : (tasks.data ?? []).length === 0 ? (
        <EmptyState title="Задач нет" hint="Добавьте первую задачу выше." />
      ) : (
        <div className="card divide-y divide-sand-100">
          {(tasks.data ?? []).map((t) => {
            const overdue =
              !t.done &&
              !!t.dueDate &&
              new Date(t.dueDate).getTime() < Date.now();
            return (
              <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                <input
                  aria-label="Выполнена"
                  type="checkbox"
                  checked={t.done}
                  onChange={(e) =>
                    updateTask.mutate({
                      id: t.id,
                      data: { done: e.target.checked },
                    })
                  }
                />
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      t.done
                        ? "truncate text-sm line-through opacity-50"
                        : "truncate text-sm font-medium"
                    }
                  >
                    {t.title}
                  </p>
                  <p className="text-xs text-ink-900/40">
                    {[
                      t.deal && `Сделка №${t.deal.number} ${t.deal.title}`,
                      t.client?.name,
                      t.assignee?.name && `исп.: ${t.assignee.name}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {t.dueDate && (
                  <span
                    className={
                      overdue
                        ? "badge bg-rose-50 text-rose-600 ring-1 ring-rose-200"
                        : "badge bg-sand-100 text-ink-900/60"
                    }
                  >
                    {date(t.dueDate)}
                  </span>
                )}
                <button
                  type="button"
                  aria-label="Удалить задачу"
                  className="grid h-8 w-8 place-items-center rounded-lg text-ink-900/30 hover:bg-rose-50 hover:text-rose-600"
                  onClick={() => removeTask.mutate(t.id)}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
