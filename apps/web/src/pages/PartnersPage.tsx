/**
 * Партнёры: коллаборации по обмену клиентами и цеха-подрядчики.
 * По правкам заказчика — отдельный раздел перед «Финансами». Свой цех
 * отмечается флажком: он подставляется в заказ и его можно исправить.
 */
import {
  PARTNER_KIND_LABELS,
  type PartnerInput,
  partnerInput,
} from "@crmbase/shared";
import { useState } from "react";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { ApiError } from "../lib/api";
import { money, num } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import { useDeletePartner, usePartners, useSavePartner } from "../lib/queries";
import { toast } from "../lib/toast";
import type { Partner } from "../lib/types";

type KindFilter = "" | "COLLAB" | "WORKSHOP";

export function PartnersPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<KindFilter>("");
  const [form, setForm] = useState<Partner | null | undefined>();
  const [toDelete, setToDelete] = useState<Partner | null>(null);

  const partners = usePartners(kind || undefined, {
    from: from || undefined,
    to: to || undefined,
  });
  const removePartner = useDeletePartner();
  const rows = partners.data ?? [];

  const collabs = rows.filter((p) => p.kind === "COLLAB");
  const workshops = rows.filter((p) => p.kind === "WORKSHOP");
  const referred = rows.reduce((acc, p) => acc + (p._count?.referrals ?? 0), 0);
  const revenue = rows.reduce((acc, p) => acc + (p.referralRevenue ?? 0), 0);

  return (
    <div>
      <PageHeader
        title="Партнёры"
        subtitle="Коллаборации по обмену клиентами и цеха, которые выполняют работы"
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setForm(null)}
          >
            + Партнёр
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <label className="label">
          Период с
          <input
            type="date"
            className="input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="label">
          По
          <input
            type="date"
            className="input"
            value={to}
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <p className="self-end text-sm text-ink-900/60">
          Цехи: по дате поступления. Коллаборации: по дате выдачи заказа.
          Стоимость одного заказа может учитываться у нескольких цехов.
        </p>
      </div>
      {/* Сводка: сколько партнёров и что они принесли */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card px-4 py-3">
          <p className="text-sm text-ink-900/55">Коллаборации</p>
          <p className="mt-1 font-display text-2xl font-semibold">
            {num(collabs.length)}
          </p>
          <p className="text-xs text-ink-900/40">обмен клиентами</p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-sm text-ink-900/55">Цеха</p>
          <p className="mt-1 font-display text-2xl font-semibold">
            {num(workshops.length)}
          </p>
          <p className="text-xs text-ink-900/40">
            {workshops.some((w) => w.isOwn)
              ? "включая свой цех"
              : "свой цех не отмечен"}
          </p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-sm text-ink-900/55">Приведено клиентов</p>
          <p className="mt-1 font-display text-2xl font-semibold">
            {num(referred)}
          </p>
          <p className="text-xs text-ink-900/40">по кросс-маркетингу</p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-sm text-ink-900/55">Стоимость заказов партнёров</p>
          <p className="mt-1 font-display text-2xl font-semibold">
            {money(revenue)}
          </p>
          <p className="text-xs text-ink-900/40">
            коллаборации — выдача, цехи — поступление
          </p>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(
          [
            ["", "Все"],
            ["COLLAB", "Коллаборации"],
            ["WORKSHOP", "Цеха"],
          ] as [KindFilter, string][]
        ).map(([value, label]) => (
          <button
            key={value || "all"}
            type="button"
            className={value === kind ? "btn-primary" : "btn"}
            onClick={() => setKind(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {partners.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Партнёров пока нет"
          hint="Добавьте ателье, обувные магазины или цеха, с которыми работаете"
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/45">
                <th className="px-4 py-3">Партнёр</th>
                <th className="px-4 py-3">Тип</th>
                <th className="px-4 py-3">Контакты</th>
                <th className="px-4 py-3">Промокод</th>
                <th className="px-4 py-3 text-right">Клиентов</th>
                <th className="px-4 py-3 text-right">Заказов</th>
                <th className="px-4 py-3 text-right">
                  Стоимость заказов / затраты цеха
                </th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr
                  key={p.id}
                  className={`border-b border-sand-100 last:border-0 ${p.active ? "" : "opacity-50"}`}
                >
                  <td className="px-4 py-3">
                    <div className="font-medium">{p.name}</div>
                    {p.contact && (
                      <div className="text-xs text-ink-900/45">{p.contact}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full border border-sand-200 px-2 py-0.5 text-xs">
                      {PARTNER_KIND_LABELS[p.kind]}
                    </span>
                    {p.isOwn && (
                      <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">
                        свой
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/70">
                    {p.phone || p.email || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {p.promoCode ? (
                      <code className="rounded bg-sand-100 px-1.5 py-0.5 text-xs">
                        {p.promoCode}
                      </code>
                    ) : (
                      <span className="text-ink-900/30">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {num(p._count?.referrals ?? 0)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {num(p.periodOrders ?? p._count?.deals ?? 0)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {money(p.referralRevenue ?? 0)}
                    {p.kind === "WORKSHOP" && (
                      <span className="block text-xs text-ink-900/60">
                        Затраты: {money(p.workshopCost ?? 0)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setForm(p)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-rose-600"
                      onClick={() => setToDelete(p)}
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

      {form !== undefined && (
        <PartnerForm partner={form} onClose={() => setForm(undefined)} />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить партнёра?"
        message={`«${toDelete?.name}» пропадёт из списка. Если на него ссылаются клиенты или заказы, снимите отметку «активен» вместо удаления.`}
        confirmLabel="Удалить"
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removePartner.mutateAsync(toDelete.id);
            toast("Партнёр удалён");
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

function PartnerForm({
  partner,
  onClose,
}: {
  partner: Partner | null;
  onClose: () => void;
}) {
  const save = useSavePartner();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [values, setValues] = useState<PartnerInput>({
    name: partner?.name ?? "",
    kind: partner?.kind ?? "COLLAB",
    isOwn: partner?.isOwn ?? false,
    contact: partner?.contact ?? "",
    phone: partner?.phone ?? "",
    email: partner?.email ?? "",
    address: partner?.address ?? "",
    promoCode: partner?.promoCode ?? "",
    notes: partner?.notes ?? "",
    active: partner?.active ?? true,
  });

  const set = <K extends keyof PartnerInput>(key: K, v: PartnerInput[K]) =>
    setValues((prev) => ({ ...prev, [key]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = partnerInput.safeParse(values);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    try {
      await save.mutateAsync({ id: partner?.id, data: parsed.data });
      toast(partner ? "Партнёр обновлён" : "Партнёр добавлен");
      onClose();
    } catch (err) {
      toast(
        err instanceof ApiError ? err.message : "Не удалось сохранить",
        "error",
      );
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={partner ? "Партнёр" : "Новый партнёр"}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-4">
        <FormErrors errors={errors} />

        <div>
          <label className="label" htmlFor="p-name">
            Название *
          </label>
          <input
            id="p-name"
            className="input"
            placeholder="Например: Ателье на Лиговском"
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
          />
          <FieldError msg={errors.name} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="p-kind">
              Тип
            </label>
            <select
              id="p-kind"
              className="input"
              value={values.kind}
              onChange={(e) =>
                set("kind", e.target.value as PartnerInput["kind"])
              }
            >
              <option value="COLLAB">Коллаборация</option>
              <option value="WORKSHOP">Цех</option>
            </select>
          </div>
          <div className="flex items-end gap-4 pb-2">
            {values.kind === "WORKSHOP" && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={values.isOwn}
                  onChange={(e) => set("isOwn", e.target.checked)}
                />
                Свой цех
              </label>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={values.active}
                onChange={(e) => set("active", e.target.checked)}
              />
              Активен
            </label>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="p-contact">
              Контактное лицо
            </label>
            <input
              id="p-contact"
              className="input"
              value={values.contact ?? ""}
              onChange={(e) => set("contact", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="p-phone">
              Телефон
            </label>
            <input
              id="p-phone"
              className="input"
              placeholder="+7 (999) 123-45-67"
              value={values.phone ?? ""}
              onChange={(e) => set("phone", e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="p-email">
              Email
            </label>
            <input
              id="p-email"
              className="input"
              value={values.email ?? ""}
              onChange={(e) => set("email", e.target.value)}
            />
            <FieldError msg={errors.email} />
          </div>
          <div>
            <label className="label" htmlFor="p-promo">
              Промокод
            </label>
            <input
              id="p-promo"
              className="input"
              placeholder="ATELIER10"
              value={values.promoCode ?? ""}
              onChange={(e) => set("promoCode", e.target.value.toUpperCase())}
            />
            <p className="mt-1 text-xs text-ink-900/40">
              по нему отслеживаем, кого привёл партнёр
            </p>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="p-address">
            Адрес
          </label>
          <input
            id="p-address"
            className="input"
            value={values.address ?? ""}
            onChange={(e) => set("address", e.target.value)}
          />
        </div>

        <div>
          <label className="label" htmlFor="p-notes">
            Заметки
          </label>
          <textarea
            id="p-notes"
            className="input min-h-20"
            placeholder="Условия обмена клиентами, скидки, договорённости"
            value={values.notes ?? ""}
            onChange={(e) => set("notes", e.target.value)}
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
