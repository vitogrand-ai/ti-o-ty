import { type ClientInput, clientInput } from "@crmbase/shared";
import { useState } from "react";
import { FieldError, FormErrors } from "../../components/FormErrors";
import { ApiError } from "../../lib/api";
import { zodErrorMap } from "../../lib/form";
import { usePartners, useSaveClient, useSources } from "../../lib/queries";
import { toast } from "../../lib/toast";
import type { Client } from "../../lib/types";

const LABELS: Record<string, string> = {
  name: "Имя",
  phone: "Телефон",
  email: "Email",
  company: "Компания",
  inn: "ИНН",
  sourceId: "Источник",
  notes: "Заметки",
  birthDate: "Дата рождения",
  npsScore: "Оценка NPS",
  referrerId: "От кого пришёл",
};

/** Форма клиента: валидация — общей zod-схемой clientInput из shared. */
export function ClientForm({
  client,
  onSaved,
  onCancel,
}: {
  client?: Client | null;
  onSaved: (c: Client) => void;
  onCancel: () => void;
}) {
  const sources = useSources();
  const partners = usePartners();
  const save = useSaveClient();
  const [values, setValues] = useState<ClientInput>({
    name: client?.name ?? "",
    phone: client?.phone ?? "",
    email: client?.email ?? "",
    company: client?.company ?? "",
    inn: client?.inn ?? "",
    sourceId: client?.sourceId ?? "",
    notes: client?.notes ?? "",
    // Дата рождения — под подарочные баллы программы лояльности
    birthDate: client?.birthDate
      ? (client.birthDate.slice(0, 10) as unknown as Date)
      : undefined,
    npsScore: client?.npsScore ?? undefined,
    referrerId: client?.referrerId ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  const set = <K extends keyof ClientInput>(k: K, v: ClientInput[K]) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Форму открывают поверх другой (новый клиент прямо из сделки) — внешняя
    // не должна отправиться заодно, даже если окно вдруг окажется внутри неё.
    e.stopPropagation();
    setApiError(undefined);
    const parsed = clientInput.safeParse(values);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      const saved = await save.mutateAsync({
        id: client?.id,
        data: parsed.data,
      });
      toast(client ? "Клиент обновлён" : "Клиент создан");
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="cf-name">
          Имя / название *
        </label>
        <input
          id="cf-name"
          className="input"
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
        />
        <FieldError msg={errors.name} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="cf-phone">
            Телефон
          </label>
          <input
            id="cf-phone"
            className="input"
            value={values.phone}
            onChange={(e) => set("phone", e.target.value)}
            placeholder="+7 (___) ___-__-__"
          />
          <FieldError msg={errors.phone} />
        </div>
        <div>
          <label className="label" htmlFor="cf-email">
            Email
          </label>
          <input
            id="cf-email"
            className="input"
            value={values.email}
            onChange={(e) => set("email", e.target.value)}
          />
          <FieldError msg={errors.email} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="cf-company">
            Компания
          </label>
          <input
            id="cf-company"
            className="input"
            value={values.company}
            onChange={(e) => set("company", e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="cf-inn">
            ИНН
          </label>
          <input
            id="cf-inn"
            className="input"
            value={values.inn}
            onChange={(e) => set("inn", e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="cf-source">
            Источник привлечения
          </label>
          <select
            id="cf-source"
            className="input"
            value={values.sourceId}
            onChange={(e) => set("sourceId", e.target.value)}
          >
            <option value="">— не указан —</option>
            {(sources.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cf-referrer">
            От кого пришёл
          </label>
          <select
            id="cf-referrer"
            className="input"
            value={values.referrerId ?? ""}
            onChange={(e) => set("referrerId", e.target.value)}
          >
            <option value="">— не от партнёра —</option>
            {(partners.data ?? [])
              .filter((p) => p.active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <p className="mt-1 text-xs text-ink-900/40">кросс-маркетинг</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="cf-birth">
            Дата рождения
          </label>
          <input
            id="cf-birth"
            type="date"
            className="input"
            value={(values.birthDate as unknown as string) ?? ""}
            onChange={(e) =>
              set("birthDate", e.target.value as unknown as Date)
            }
          />
          <p className="mt-1 text-xs text-ink-900/40">
            для подарочных баллов ко дню рождения
          </p>
        </div>
        <div>
          <label className="label" htmlFor="cf-nps">
            Оценка NPS
          </label>
          <select
            id="cf-nps"
            className="input"
            value={values.npsScore ?? ""}
            onChange={(e) =>
              set(
                "npsScore",
                e.target.value === ""
                  ? (undefined as unknown as number)
                  : Number(e.target.value),
              )
            }
          >
            <option value="">— не спрашивали —</option>
            {Array.from({ length: 11 }, (_, i) => i).map((n) => (
              <option key={n} value={n}>
                {n} — {n >= 9 ? "промоутер" : n >= 7 ? "нейтрал" : "критик"}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-900/40">
            «Насколько вероятно, что порекомендуете нас?»
          </p>
        </div>
      </div>

      <div>
        <label className="label" htmlFor="cf-notes">
          Заметки
        </label>
        <textarea
          id="cf-notes"
          className="input min-h-20"
          value={values.notes}
          onChange={(e) => set("notes", e.target.value)}
        />
      </div>

      <FormErrors
        errors={errors}
        labelFor={(k) => LABELS[k]}
        apiError={apiError}
      />

      <div className="flex justify-end gap-2 pt-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Отмена
        </button>
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Сохраняем…" : "Сохранить"}
        </button>
      </div>
    </form>
  );
}
