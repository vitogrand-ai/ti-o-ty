import { ClientVip } from "../components/Revision9";
import {
  formatPhone,
  INTERACTION_LABELS,
  InteractionType,
  LOYALTY_LEVEL_LABELS,
} from "@crmbase/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { LoyaltyPanel } from "../components/LoyaltyPanel";
import { ConfirmDialog, Modal } from "../components/Modal";
import {
  EmptyState,
  Loading,
  PageHeader,
  SortHeader,
  type SortState,
  SourceTag,
  StageBadge,
} from "../components/ui";
import { exportXlsx } from "../lib/excel";
import { date, dateTime, money, num } from "../lib/format";
import {
  useAddInteraction,
  useClient,
  useClients,
  useDeleteClient,
  useInteractions,
  useMergeClients,
} from "../lib/queries";
import { toast } from "../lib/toast";
import type { Client } from "../lib/types";
import { ClientForm } from "./forms/ClientForm";

// Как сортировать колонки списка клиентов
type SortKey = "name" | "deals" | "spent" | "avg";
const SORT_VALUE: Record<SortKey, (c: Client) => string | number> = {
  name: (c) => c.name.toLowerCase(),
  deals: (c) => c.dealsCount ?? 0,
  spent: (c) => c.totalSpent ?? 0,
  avg: (c) => c.avgCheck ?? 0,
};
const SORT_DEFAULT_DIR: Record<SortKey, "asc" | "desc"> = {
  name: "asc",
  deals: "desc",
  spent: "desc",
  avg: "desc",
};

export function ClientsPage() {
  const search = useSearch({ from: "/clients" });
  const navigate = useNavigate({ from: "/clients" });
  const [q, setQ] = useState("");
  const [formClient, setFormClient] = useState<Client | null | undefined>();
  // undefined — форма закрыта; null — новая; Client — редактирование
  const [sort, setSort] = useState<SortState<SortKey> | null>(null);
  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s && s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: SORT_DEFAULT_DIR[key] },
    );

  const clients = useClients(q || undefined);
  const openId = search.open;

  const rows = useMemo(() => {
    const list = clients.data?.data ?? [];
    if (!sort) return list;
    const val = SORT_VALUE[sort.key];
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      const cmp =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), "ru");
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [clients.data, sort]);

  const exportExcel = () =>
    exportXlsx("клиенты", [
      {
        name: "Клиенты",
        rows: (clients.data?.data ?? []).map((c) => ({
          Клиент: c.name,
          Телефон: formatPhone(c.phone),
          Email: c.email ?? "",
          Компания: c.company ?? "",
          Источник: c.source?.name ?? "",
          "От кого пришёл": c.referrer?.name ?? "",
          Бонусы: c.loyalty?.balance ?? 0,
          "Уровень лояльности": c.loyalty
            ? LOYALTY_LEVEL_LABELS[c.loyalty.level]
            : "",
          NPS: c.npsScore ?? "",
          Сделок: c.dealsCount ?? 0,
          "Оборот, ₽": c.totalSpent ?? 0,
          "Средний чек, ₽": c.avgCheck ?? 0,
        })),
      },
    ]);

  return (
    <div>
      <PageHeader
        title="Клиенты"
        subtitle={`${num(clients.data?.total ?? 0)} клиентов · оборот ${money(clients.data?.totalSum ?? 0)}`}
        actions={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={!clients.data?.data.length}
              onClick={exportExcel}
            >
              ⬇ Excel
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setFormClient(null)}
            >
              + Клиент
            </button>
          </>
        }
      />

      <input
        aria-label="Поиск клиентов"
        className="input mb-4 max-w-sm"
        placeholder="Поиск: имя, телефон, компания…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      {clients.isLoading ? (
        <Loading />
      ) : (clients.data?.data ?? []).length === 0 ? (
        <EmptyState title="Клиентов не найдено" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <SortHeader
                  label="Клиент"
                  sortKey="name"
                  sort={sort}
                  onSort={toggleSort}
                />
                <th className="px-4 py-3">Телефон</th>
                <th className="px-4 py-3">Источник</th>
                <th className="px-4 py-3">От кого пришёл</th>
                <th className="px-4 py-3 text-right">Бонусы</th>
                <th className="px-4 py-3 text-right">NPS</th>
                <SortHeader
                  label="Сделок"
                  sortKey="deals"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <SortHeader
                  label="Оборот"
                  sortKey="spent"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <SortHeader
                  label="Средний чек"
                  sortKey="avg"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr
                  key={c.id}
                  className="cursor-pointer border-b border-sand-100 transition-colors last:border-0 hover:bg-sand-50"
                  onClick={() => navigate({ search: { open: c.id } })}
                >
                  <td className="px-4 py-3">
                    <span className="font-medium">{c.name}</span>
                    {c.isVip && (
                      <span className="ml-2 rounded bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800">
                        VIP
                      </span>
                    )}
                    {c.company && (
                      <span className="ml-1.5 text-ink-900/45">
                        · {c.company}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-ink-900/60">
                    {formatPhone(c.phone)}
                  </td>
                  <td className="px-4 py-3">
                    {c.source && (
                      <SourceTag name={c.source.name} color={c.source.color} />
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {c.referrer ? (
                      c.referrer.name
                    ) : (
                      <span className="text-ink-900/25">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {c.loyalty ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="tabular-nums font-medium">
                          {num(c.loyalty.balance)}
                        </span>
                        <span className="rounded-full border border-sand-200 px-1.5 py-0.5 text-[11px] text-ink-900/50">
                          {LOYALTY_LEVEL_LABELS[c.loyalty.level]}
                        </span>
                      </span>
                    ) : (
                      <span className="text-ink-900/25">не в программе</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {c.npsScore === null || c.npsScore === undefined ? (
                      <span className="text-ink-900/25">—</span>
                    ) : (
                      <span
                        className={
                          c.npsScore >= 9
                            ? "font-medium text-emerald-600"
                            : c.npsScore >= 7
                              ? "font-medium text-amber-600"
                              : "font-medium text-rose-600"
                        }
                      >
                        {c.npsScore}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">{c.dealsCount}</td>
                  <td className="px-4 py-3 text-right font-semibold">
                    {money(c.totalSpent ?? 0)}
                  </td>
                  <td className="px-4 py-3 text-right text-ink-900/60">
                    {money(c.avgCheck ?? 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={formClient !== undefined}
        onClose={() => setFormClient(undefined)}
        title={formClient ? "Клиент" : "Новый клиент"}
      >
        <ClientForm
          client={formClient}
          onSaved={() => setFormClient(undefined)}
          onCancel={() => setFormClient(undefined)}
        />
      </Modal>

      {openId && (
        <Modal
          open
          onClose={() => navigate({ search: { open: undefined } })}
          title="Карточка клиента"
          size="xl"
        >
          <ClientCard
            clientId={openId}
            onEdit={(c) => setFormClient(c)}
            onClose={() => navigate({ search: { open: undefined } })}
          />
        </Modal>
      )}
    </div>
  );
}

/** Карточка клиента: сделки, лента взаимодействий, файлы. */
function ClientCard({
  clientId,
  onEdit,
  onClose,
}: {
  clientId: string;
  onEdit: (c: Client) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const clientQ = useClient(clientId);
  const interactions = useInteractions({ clientId });
  const addInteraction = useAddInteraction();
  const removeClient = useDeleteClient();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<InteractionType>("NOTE");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);

  const c = clientQ.data;
  if (clientQ.isLoading || !c) return <Loading />;
  if (c.mergedIntoId)
    return (
      <div className="space-y-3">
        <p>Эта карточка объединена с основной. История перенесена.</p>
        <button
          className="btn-primary"
          onClick={() =>
            navigate({ to: "/clients", search: { open: c.mergedIntoId! } })
          }
        >
          Открыть основную карточку
        </button>
      </div>
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold">{c.name}</p>
          <p className="text-sm text-ink-900/50">
            {[c.phone, c.email, c.company, c.inn && `ИНН ${c.inn}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {c.source && (
            <div className="mt-1.5">
              <SourceTag name={c.source.name} color={c.source.color} />
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-ghost"
            title="Объединить с карточкой-дублем"
            onClick={() => setMergeOpen(true)}
          >
            Объединить дубли
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={() => onEdit(c)}
          >
            Редактировать
          </button>
          <button
            type="button"
            className="btn-ghost text-rose-600"
            onClick={() => setConfirmDelete(true)}
          >
            Удалить
          </button>
        </div>
      </div>

      {c.notes && (
        <p className="rounded-xl bg-sand-50 px-4 py-3 text-sm">{c.notes}</p>
      )}

      {/* Программа лояльности */}
      <div>
        <span className="label">Программа лояльности</span>
        <div className="mt-2">
          <ClientVip clientId={clientId} />
          <LoyaltyPanel clientId={clientId} />
        </div>
      </div>

      {/* Сделки клиента */}
      <div>
        <span className="label">Сделки</span>
        {(c.deals ?? []).length === 0 && (
          <p className="text-sm text-ink-900/40">Сделок пока нет.</p>
        )}
        <div className="space-y-1.5">
          {(c.deals ?? []).map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between rounded-xl border border-sand-200 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">
                <span className="mr-1 font-mono text-xs text-ink-900/35">
                  №{d.number}
                </span>
                {d.title}
              </span>
              {d.stage && (
                <StageBadge
                  name={d.stage.name}
                  kind={d.stage.kind}
                  color={d.stage.color}
                />
              )}
              <span className="ml-3 w-24 text-right font-semibold">
                {money(d.amount)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Лента взаимодействий */}
      <div>
        <span className="label">Лента общения</span>
        <div className="mb-2 flex gap-2">
          <select
            aria-label="Тип взаимодействия"
            className="input w-36"
            value={kind}
            onChange={(e) => setKind(e.target.value as InteractionType)}
          >
            {InteractionType.options.map((t) => (
              <option key={t} value={t}>
                {INTERACTION_LABELS[t]}
              </option>
            ))}
          </select>
          <input
            aria-label="Текст"
            className="input flex-1"
            placeholder="Что обсудили…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="btn-outline"
            disabled={addInteraction.isPending || !text.trim()}
            onClick={async () => {
              await addInteraction.mutateAsync({
                clientId,
                type: kind,
                text: text.trim(),
              });
              setText("");
            }}
          >
            Записать
          </button>
        </div>
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {(interactions.data ?? []).map((i) => (
            <div key={i.id} className="rounded-xl bg-sand-50 px-3 py-2 text-sm">
              <p className="text-xs text-ink-900/40">
                {INTERACTION_LABELS[i.type]} · {dateTime(i.createdAt)}
                {i.author ? ` · ${i.author}` : ""}
              </p>
              <p>{i.text}</p>
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-ink-900/35">Клиент с {date(c.createdAt)}</p>

      <ConfirmDialog
        open={confirmDelete}
        title="Удалить клиента?"
        message={`«${c.name}» будет удалён. Клиента со сделками удалить нельзя.`}
        onCancel={() => setConfirmDelete(false)}
        loading={removeClient.isPending}
        onConfirm={async () => {
          try {
            await removeClient.mutateAsync(c.id);
            toast("Клиент удалён");
            onClose();
          } finally {
            setConfirmDelete(false);
          }
        }}
      />

      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title={`Объединить дубли с «${c.name}»`}
      >
        <MergeClientsDialog main={c} onDone={() => setMergeOpen(false)} />
      </Modal>
    </div>
  );
}

/**
 * Выбор карточки-дубля для объединения. В поиск сразу подставляется телефон
 * основной карточки — дубль обычно записан с тем же номером в другом формате.
 */
function MergeClientsDialog({
  main,
  onDone,
}: {
  main: Client;
  onDone: () => void;
}) {
  const [q, setQ] = useState(main.phone ?? "");
  const candidates = useClients(q || undefined);
  const merge = useMergeClients();

  const list = (candidates.data?.data ?? []).filter((x) => x.id !== main.id);

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-900/60">
        Сделки, задачи, переписка и файлы дубля переедут в карточку «{main.name}
        », пустые поля дозаполнятся, дубль будет удалён.
      </p>
      <input
        aria-label="Поиск дубля"
        className="input"
        placeholder="Поиск: имя, телефон…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {list.map((x) => (
          <button
            key={x.id}
            type="button"
            disabled={merge.isPending}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-sand-200 px-3 py-2 text-left text-sm transition-colors hover:bg-sand-50"
            onClick={async () => {
              if (
                !window.confirm(
                  `Объединить «${x.name}» с «${main.name}»? Действие необратимо.`,
                )
              )
                return;
              await merge.mutateAsync({ id: main.id, duplicateId: x.id });
              toast("Карточки объединены");
              onDone();
            }}
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{x.name}</span>
              <span className="block text-xs text-ink-900/40">
                {[x.phone, x.company].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="shrink-0 text-xs text-ink-900/40">
              {x.dealsCount ?? 0} сделок
            </span>
          </button>
        ))}
        {!candidates.isLoading && list.length === 0 && (
          <p className="py-4 text-center text-sm text-ink-900/40">
            Кандидатов не найдено — измените запрос.
          </p>
        )}
      </div>
    </div>
  );
}
