import { WorkSchedule } from "../components/Revision9";
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  Role,
  userCreateInput,
  userUpdateInput,
} from "@crmbase/shared";
import { useState } from "react";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import { Loading, PageHeader } from "../components/ui";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { zodErrorMap } from "../lib/form";
import { useDeleteUser, useSaveUser, useUsers } from "../lib/queries";
import { toast } from "../lib/toast";
import type { UserRow } from "../lib/types";
import { StaffFeedback } from "../components/StaffFeedback";

export function UsersPage() {
  const { user: me } = useAuth();
  const users = useUsers();
  const removeUser = useDeleteUser();
  const [formUser, setFormUser] = useState<UserRow | null | undefined>();
  const [toDelete, setToDelete] = useState<UserRow | null>(null);
  const [feedbackUser, setFeedbackUser] = useState<UserRow | null>(null);

  return (
    <div>
      <PageHeader
        title="Пользователи"
        subtitle="Сотрудники и их роли доступа"
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setFormUser(null)}
          >
            + Сотрудник
          </button>
        }
      />

      {users.isLoading ? (
        <Loading />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Сотрудник</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Роль</th>
                <th className="px-4 py-3">Статус</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {(users.data ?? []).map((u) => (
                <tr
                  key={u.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="px-4 py-3 font-medium">
                    {u.name}
                    {u.position && (
                      <span className="ml-1.5 text-ink-900/45">
                        · {u.position}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">{u.email}</td>
                  <td className="px-4 py-3">
                    <span
                      className="badge bg-brand-50 text-brand-700"
                      title={ROLE_DESCRIPTIONS[u.role]}
                    >
                      {ROLE_LABELS[u.role]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {u.active ? (
                      <span className="badge bg-emerald-50 text-emerald-700">
                        Активен
                      </span>
                    ) : (
                      <span className="badge bg-rose-50 text-rose-600">
                        Заблокирован
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setFormUser(u)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setFeedbackUser(u)}
                    >
                      Вопросы и предложения
                    </button>
                    {u.id !== me?.id && (
                      <button
                        type="button"
                        className="btn-ghost px-2 py-1 text-xs text-rose-600"
                        onClick={() => setToDelete(u)}
                      >
                        Удалить
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <WorkSchedule />
      <Modal
        open={!!feedbackUser}
        onClose={() => setFeedbackUser(null)}
        title={`Обращения: ${feedbackUser?.name ?? ""}`}
      >
        {feedbackUser && <StaffFeedback userId={feedbackUser.id} />}
      </Modal>
      <Modal
        open={formUser !== undefined}
        onClose={() => setFormUser(undefined)}
        title={formUser ? "Сотрудник" : "Новый сотрудник"}
      >
        <UserForm user={formUser} onDone={() => setFormUser(undefined)} />
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить сотрудника?"
        message={`Учётная запись «${toDelete?.name}» будет удалена. Обычно достаточно блокировки.`}
        onCancel={() => setToDelete(null)}
        loading={removeUser.isPending}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removeUser.mutateAsync(toDelete.id);
            toast("Сотрудник удалён");
          } finally {
            setToDelete(null);
          }
        }}
      />
    </div>
  );
}

/** Служебное значение пункта «+ Новая должность…» в списке */
const NEW_POSITION = "__new__";

function UserForm({
  user,
  onDone,
}: {
  user?: UserRow | null;
  onDone: () => void;
}) {
  const save = useSaveUser();
  const [values, setValues] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
    role: user?.role ?? ("MANAGER" as Role),
    position: user?.position ?? "",
    active: user?.active ?? true,
    password: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();
  const [customPosition, setCustomPosition] = useState(false);

  // Справочник должностей: названия ролей плюс всё, что уже заведено у
  // сотрудников. Отдельной таблицы нет — новая должность попадает в список,
  // как только её сохранят хотя бы у одного сотрудника.
  const users = useUsers();
  const positions = [
    ...new Set(
      [
        ...Object.values(ROLE_LABELS).filter((l) => l !== "Сотрудник"),
        ...(users.data ?? []).map((u) => u.position?.trim() ?? ""),
      ].filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, "ru"));

  const set = (k: keyof typeof values, v: string | boolean) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(undefined);
    const schema = user ? userUpdateInput : userCreateInput;
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ id: user?.id, data: parsed.data as never });
      toast(user ? "Сотрудник обновлён" : "Сотрудник создан");
      onDone();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="uf-name">
            Имя *
          </label>
          <input
            id="uf-name"
            className="input"
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
          />
          <FieldError msg={errors.name} />
        </div>
        <div>
          <label className="label" htmlFor="uf-position">
            Должность
          </label>
          {customPosition ? (
            <div className="flex gap-2">
              <input
                id="uf-position"
                className="input"
                placeholder="Новая должность"
                autoFocus
                value={values.position}
                onChange={(e) => set("position", e.target.value)}
              />
              <button
                type="button"
                className="btn-ghost shrink-0 px-2 text-xs"
                onClick={() => {
                  setCustomPosition(false);
                  set("position", user?.position ?? "");
                }}
              >
                Из списка
              </button>
            </div>
          ) : (
            <select
              id="uf-position"
              className="input"
              value={values.position}
              onChange={(e) => {
                if (e.target.value === NEW_POSITION) {
                  setCustomPosition(true);
                  set("position", "");
                } else set("position", e.target.value);
              }}
            >
              <option value="">Не указана</option>
              {positions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={NEW_POSITION}>+ Новая должность…</option>
            </select>
          )}
        </div>
      </div>

      {!user && (
        <div>
          <label className="label" htmlFor="uf-email">
            Email *
          </label>
          <input
            id="uf-email"
            className="input"
            value={values.email}
            onChange={(e) => set("email", e.target.value)}
          />
          <FieldError msg={errors.email} />
        </div>
      )}

      <div>
        <label className="label" htmlFor="uf-role">
          Роль
        </label>
        <select
          id="uf-role"
          className="input"
          value={values.role}
          onChange={(e) => set("role", e.target.value)}
        >
          {Role.options.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-ink-900/45">
          {ROLE_DESCRIPTIONS[values.role as Role]}
        </p>
      </div>

      <div>
        <label className="label" htmlFor="uf-password">
          {user ? "Новый пароль (пусто — не менять)" : "Пароль *"}
        </label>
        <input
          id="uf-password"
          type="password"
          autoComplete="new-password"
          className="input"
          value={values.password}
          onChange={(e) => set("password", e.target.value)}
        />
        <FieldError msg={errors.password} />
      </div>

      {user && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={values.active}
            onChange={(e) => set("active", e.target.checked)}
          />
          учётная запись активна
        </label>
      )}

      <FormErrors errors={errors} apiError={apiError} />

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
