import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { DealDetails } from "../components/DealDetails";
import { Modal } from "../components/Modal";
import {
  EmptyState,
  Loading,
  PageHeader,
  SortHeader,
  type SortState,
  StageBadge,
} from "../components/ui";
import { api } from "../lib/api";
import { exportXlsx } from "../lib/excel";
import { date, dateShort, money, num } from "../lib/format";
import { toast } from "../lib/toast";
import { useBulkStage, useDeals, usePipelines } from "../lib/queries";
import type { Deal } from "../lib/types";
import { DealForm } from "./forms/DealForm";

const PAGE_SIZE = 50;

// Как сортировать каждую колонку и её направление по умолчанию
type SortKey =
  | "number"
  | "title"
  | "client"
  | "stage"
  | "owner"
  | "createdAt"
  | "amount";
const SORT_VALUE: Record<SortKey, (d: Deal) => string | number> = {
  number: (d) => d.number,
  title: (d) => d.title.toLowerCase(),
  client: (d) => (d.client?.name ?? "").toLowerCase(),
  // Этапы — в порядке воронки: рабочие по position, затем Успех и Отказ
  stage: (d) =>
    (d.stage?.kind === "WON" ? 1000 : d.stage?.kind === "LOST" ? 2000 : 0) +
    (d.stage?.position ?? 0),
  owner: (d) => (d.owner?.name ?? "").toLowerCase(),
  createdAt: (d) => new Date(d.createdAt).getTime(),
  amount: (d) => d.amount,
};
const SORT_DEFAULT_DIR: Record<SortKey, "asc" | "desc"> = {
  number: "desc",
  title: "asc",
  client: "asc",
  stage: "asc",
  owner: "asc",
  createdAt: "desc",
  amount: "desc",
};

export function DealsPage() {
  const search = useSearch({ from: "/deals" });
  const navigate = useNavigate({ from: "/deals" });
  const [q, setQ] = useState("");
  const [stageId, setStageId] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [createOpen, setCreateOpen] = useState(false);
  const [sort, setSort] = useState<SortState<SortKey> | null>(null);
  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s && s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: SORT_DEFAULT_DIR[key] },
    );

  const pipelines = usePipelines();
  const deals = useDeals({
    search: q || undefined,
    stageId: stageId || undefined,
    limit,
  });

  // Массовые операции: выбор чекбоксами + смена этапа пачкой
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkStageId, setBulkStageId] = useState("");
  const bulk = useBulkStage();
  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rows = useMemo(() => {
    const list = deals.data?.data ?? [];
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
  }, [deals.data, sort]);

  // Excel: выгружаем по всему отфильтрованному набору, а не по видимой странице
  const exportExcel = async () => {
    const all = await api.get<{ data: Deal[] }>(
      `/deals?limit=1000${q ? `&search=${encodeURIComponent(q)}` : ""}${stageId ? `&stageId=${stageId}` : ""}`,
    );
    const paidOf = (d: Deal) =>
      (d.payments ?? []).reduce((acc, p) => acc + p.amount, 0);
    await exportXlsx("сделки", [
      {
        name: "Сделки",
        rows: all.data.map((d) => ({
          "№": d.number,
          Сделка: d.title,
          Клиент: d.client?.name ?? "",
          Телефон: d.client?.phone ?? "",
          Этап: d.stage?.name ?? "",
          Ответственный: d.owner?.name ?? "",
          Источник: d.source?.name ?? "",
          Изделие: d.itemName ?? "",
          Создана: date(d.createdAt),
          Готовность: d.readyAt ? date(d.readyAt) : "",
          "Сумма, ₽": d.amount,
          "Оплачено, ₽": paidOf(d),
          "Остаток, ₽": Math.max(0, d.amount - paidOf(d)),
        })),
      },
    ]);
  };

  const allStages = (pipelines.data ?? []).flatMap((p) =>
    p.stages.map((s) => ({
      ...s,
      label:
        (pipelines.data ?? []).length > 1 ? `${p.name} · ${s.name}` : s.name,
    })),
  );

  const openId = search.open;
  const close = () => navigate({ search: { open: undefined } });

  return (
    <div>
      <PageHeader
        title="Сделки"
        subtitle={`${num(deals.data?.total ?? 0)} сделок на ${money(deals.data?.totalSum ?? 0)}`}
        actions={
          <>
            <button
              type="button"
              className="btn-outline"
              disabled={!deals.data?.data.length}
              onClick={exportExcel}
            >
              ⬇ Excel
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setCreateOpen(true)}
            >
              + Сделка
            </button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <input
          aria-label="Поиск"
          className="input max-w-xs"
          placeholder="Поиск: номер, название, клиент…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            // Смена фильтра сбрасывает выбор — чтобы не применить действие к невидимым строкам
            setSelected(new Set());
          }}
        />
        <select
          aria-label="Этап"
          className="input w-56"
          value={stageId}
          onChange={(e) => {
            setStageId(e.target.value);
            setSelected(new Set());
          }}
        >
          <option value="">Все этапы</option>
          {allStages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {deals.isLoading ? (
        <Loading />
      ) : (deals.data?.data ?? []).length === 0 ? (
        <EmptyState
          title="Сделок не найдено"
          hint="Создайте первую сделку или измените фильтры."
          action={
            <button
              type="button"
              className="btn-primary"
              onClick={() => setCreateOpen(true)}
            >
              + Сделка
            </button>
          }
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label="Выбрать все"
                    checked={rows.length > 0 && selected.size === rows.length}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? new Set(rows.map((d) => d.id))
                          : new Set(),
                      )
                    }
                  />
                </th>
                <SortHeader
                  label="№"
                  sortKey="number"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Сделка"
                  sortKey="title"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Клиент"
                  sortKey="client"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Этап"
                  sortKey="stage"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Ответственный"
                  sortKey="owner"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Создана"
                  sortKey="createdAt"
                  sort={sort}
                  onSort={toggleSort}
                />
                <SortHeader
                  label="Сумма"
                  sortKey="amount"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr
                  key={d.id}
                  className="cursor-pointer border-b border-sand-100 transition-colors last:border-0 hover:bg-sand-50"
                  onClick={() => navigate({ search: { open: d.id } })}
                >
                  <td className="px-4 py-3">
                    {/* Клик по чекбоксу не должен открывать карточку сделки */}
                    <input
                      type="checkbox"
                      aria-label={`Выбрать сделку №${d.number}`}
                      checked={selected.has(d.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleSelected(d.id)}
                    />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-900/40">
                    {d.number}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    {d.title}
                    {d.tasks?.some(
                      (t) =>
                        !t.done &&
                        t.dueDate &&
                        new Date(t.dueDate) <= new Date(),
                    ) && (
                      <span
                        className="ml-2 text-amber-600"
                        title="Наступил срок задачи"
                      >
                        ●
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {d.client?.name}
                  </td>
                  <td className="px-4 py-3">
                    {d.stage && (
                      <StageBadge
                        name={d.stage.name}
                        kind={d.stage.kind}
                        color={d.stage.color}
                      />
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {d.owner?.name ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {dateShort(d.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">
                    {money(d.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(deals.data?.total ?? 0) > limit && (
            <div className="border-t border-sand-200 p-3 text-center">
              <button
                type="button"
                className="btn-outline"
                onClick={() => setLimit((l) => l + PAGE_SIZE)}
              >
                Показать ещё ({num((deals.data?.total ?? 0) - limit)})
              </button>
            </div>
          )}
        </div>
      )}

      {/* Липкая панель массовых действий */}
      {selected.size > 0 && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center gap-3 rounded-2xl bg-ink-900 px-5 py-3 text-white shadow-float">
          <span className="text-sm font-semibold">
            Выбрано: {selected.size}
          </span>
          <select
            aria-label="Новый этап"
            className="rounded-lg border border-white/20 bg-ink-800 px-2 py-1.5 text-sm text-white"
            value={bulkStageId}
            onChange={(e) => setBulkStageId(e.target.value)}
          >
            <option value="">Перевести на этап…</option>
            {allStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-primary py-1.5"
            disabled={!bulkStageId || bulk.isPending}
            onClick={async () => {
              await bulk.mutateAsync({
                ids: [...selected],
                stageId: bulkStageId,
              });
              toast(`Перенесено сделок: ${selected.size}`);
              setSelected(new Set());
              setBulkStageId("");
            }}
          >
            Применить
          </button>
          <button
            type="button"
            className="text-sm text-white/60 hover:text-white"
            onClick={() => setSelected(new Set())}
          >
            Снять выбор
          </button>
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Новая сделка"
        size="wide"
      >
        <DealForm
          onSaved={() => setCreateOpen(false)}
          onCancel={() => setCreateOpen(false)}
        />
      </Modal>

      {openId && (
        <Modal open onClose={close} title="Сделка" size="wide">
          <DealDetails dealId={openId} onClose={close} />
        </Modal>
      )}
    </div>
  );
}
