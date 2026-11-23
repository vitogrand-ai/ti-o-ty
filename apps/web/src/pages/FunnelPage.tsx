/**
 * Воронка — kanban по этапам выбранной воронки.
 * Перенос сделки: HTML5 drag-and-drop + селект в карточке (клавиатура/тач).
 * При переносе в этап LOST запрашивается причина отказа.
 */
import { LOST_REASONS } from "@crmbase/shared";
import clsx from "clsx";
import { useMemo, useState } from "react";
import { DealDetails } from "../components/DealDetails";
import { Modal } from "../components/Modal";
import { WorkshopDots } from "../components/WorkshopDot";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { dateShort, money, num, paymentStatus } from "../lib/format";
import { useDeals, useMoveDealStage, usePipelines } from "../lib/queries";
import type { Deal, Payment, Stage } from "../lib/types";
import { DealForm } from "./forms/DealForm";

/**
 * Сколько этапов помещается на первом экране воронки. Заказчик работает
 * пятью рабочими этапами («Новый заказ» … «Выдача заказа») — они должны быть
 * видны без прокрутки, а «Ждун», «Неквал», «Успех» и «Отказ» открываются
 * прокруткой вправо.
 */
const FIRST_PAGE_STAGES = 5;

export function FunnelPage() {
  const pipelines = usePipelines();
  const [pipelineId, setPipelineId] = useState<string | undefined>();
  const pipeline =
    pipelines.data?.find((p) => p.id === pipelineId) ??
    pipelines.data?.find((p) => p.isDefault) ??
    pipelines.data?.[0];

  const deals = useDeals({ pipelineId: pipeline?.id, limit: 500 });
  const move = useMoveDealStage();

  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const [openDeal, setOpenDeal] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [lostMove, setLostMove] = useState<{
    dealId: string;
    stageId: string;
  } | null>(null);
  const [lostReason, setLostReason] = useState(LOST_REASONS[0]);

  // Ширина колонки: доску делим на первые пять этапов — их видно сразу,
  // остальные (отстойники и финальные) уезжают за правый край
  const visibleStages = Math.min(
    FIRST_PAGE_STAGES,
    pipeline?.stages.length ?? 1,
  );
  const columnBasis = `calc((100% - ${(visibleStages - 1) * 8}px) / ${visibleStages})`;

  const byStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const d of deals.data?.data ?? []) {
      const list = map.get(d.stageId) ?? [];
      list.push(d);
      map.set(d.stageId, list);
    }
    return map;
  }, [deals.data]);

  if (pipelines.isLoading) return <Loading />;
  if (!pipeline) {
    return (
      <EmptyState
        title="Нет ни одной воронки"
        hint="Создайте воронку и этапы в разделе «Настройки»."
      />
    );
  }

  const doMove = (deal: Deal, stage: Stage) => {
    if (deal.stageId === stage.id) return;
    if (stage.kind === "LOST") {
      setLostMove({ dealId: deal.id, stageId: stage.id });
      return;
    }
    move.mutate({ id: deal.id, stageId: stage.id });
  };

  return (
    <div>
      <PageHeader
        title="Воронка"
        subtitle={pipeline.name}
        actions={
          <>
            {(pipelines.data ?? []).length > 1 && (
              <select
                aria-label="Воронка"
                className="input w-48"
                value={pipeline.id}
                onChange={(e) => setPipelineId(e.target.value)}
              >
                {(pipelines.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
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

      {deals.isLoading ? (
        <Loading />
      ) : (
        // Высота доски ограничена экраном: горизонтальная полоса всегда на виду,
        // а карточки скроллятся внутри своей колонки
        <div className="kanban flex h-[calc(100vh-13rem)] gap-2 overflow-x-auto pb-1">
          {/*
            Ширину колонки считаем не по всем этапам, а по FIRST_PAGE_STAGES:
            на первом экране должны стоять ровно пять рабочих этапов заказа,
            а «Ждун», «Неквал» и финальные — за правым краем, по прокрутке.
          */}
          {pipeline.stages.map((stage) => {
            const list = byStage.get(stage.id) ?? [];
            const sum = list.reduce((acc, d) => acc + d.amount, 0);
            const color = stage.color || "#3d47f0";
            return (
              <section
                key={stage.id}
                aria-label={stage.name}
                className={clsx(
                  "flex h-full min-w-44 shrink-0 flex-col overflow-hidden rounded-2xl bg-sand-50/70 transition-colors",
                  overCol === stage.id && "bg-brand-50 ring-2 ring-brand-300",
                )}
                style={{ flexBasis: columnBasis }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverCol(stage.id);
                }}
                onDragLeave={() => setOverCol(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOverCol(null);
                  const deal = deals.data?.data.find((d) => d.id === dragId);
                  if (deal) doMove(deal, stage);
                  setDragId(null);
                }}
              >
                {/* Две строки: узкой колонке не приходится обрезать название.
                    Длинное имя этапа переносим, а не режем многоточием */}
                <header className="px-2.5 pb-2 pt-3">
                  <h2 className="flex min-w-0 items-start gap-1.5 text-sm font-semibold">
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="min-w-0 leading-tight">{stage.name}</span>
                  </h2>
                  <p className="mt-0.5 pl-3.5 text-[11px] text-ink-900/40">
                    {num(list.length)} · {money(sum)}
                  </p>
                </header>

                <div className="kanban-col flex min-h-24 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-3">
                  {list.map((deal) => (
                    <article
                      key={deal.id}
                      draggable
                      onDragStart={() => setDragId(deal.id)}
                      onDragEnd={() => setDragId(null)}
                      className={clsx(
                        "card cursor-grab p-2.5 transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-float",
                        dragId === deal.id && "opacity-50",
                      )}
                    >
                      <button
                        type="button"
                        className="w-full text-left"
                        onClick={() => setOpenDeal(deal.id)}
                      >
                        <p className="truncate text-[13px] font-semibold leading-snug">
                          <span className="mr-1 font-mono text-[11px] text-ink-900/35">
                            №{deal.number}
                          </span>
                          {deal.client?.name || deal.title}
                          {deal.tasks?.some(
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
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-ink-900/45">
                          {deal.items
                            ?.map((i) =>
                              [i.itemName, i.product?.name]
                                .filter(Boolean)
                                .join(": "),
                            )
                            .filter(Boolean)
                            .join(" · ") ||
                            deal.itemName ||
                            deal.title}
                          {deal.owner ? ` · ${deal.owner.name}` : ""}
                          {deal.itemName ? ` · ${deal.itemName}` : ""}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-brand-600">
                            {money(deal.amount)}
                            {deal.amount > 0 && (
                              <PaymentDot
                                amount={deal.amount}
                                payments={deal.payments}
                              />
                            )}
                          </p>
                          {deal.readyAt && stage.kind === "OPEN" && (
                            <span
                              className={clsx(
                                "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                                new Date(deal.readyAt).getTime() < Date.now()
                                  ? "bg-rose-100 text-rose-600"
                                  : "bg-sand-100 text-ink-900/50",
                              )}
                              title="Дата готовности"
                            >
                              к {dateShort(deal.readyAt)}
                            </span>
                          )}
                        </div>
                      </button>
                      {/* Смена этапа без drag'n'drop (клавиатура/тач) */}
                      <select
                        aria-label="Переместить на этап"
                        className="mt-1.5 w-full rounded-lg border border-sand-200 bg-sand-50 px-2 py-0.5 text-[11px] text-ink-900/60"
                        value={deal.stageId}
                        onChange={(e) => {
                          const target = pipeline.stages.find(
                            (s) => s.id === e.target.value,
                          );
                          if (target) doMove(deal, target);
                        }}
                      >
                        {pipeline.stages.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      {/* Светофор цеха прямо в карточке (доработка 8, п. 4):
                          сколько изделий в заказе — столько кружков, цвета
                          те же, что в разделе «Цех» */}
                      {stage.isWorkshop && (
                        <div className="mt-1.5">
                          <WorkshopDots deal={deal} />
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Причина отказа при dnd в LOST */}
      <Modal
        open={!!lostMove}
        onClose={() => setLostMove(null)}
        title="Причина отказа"
      >
        <div className="space-y-4">
          <select
            aria-label="Причина отказа"
            className="input"
            value={lostReason}
            onChange={(e) => setLostReason(e.target.value)}
          >
            {LOST_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setLostMove(null)}
            >
              Отмена
            </button>
            <button
              type="button"
              className="btn bg-rose-600 text-white hover:bg-rose-700"
              onClick={async () => {
                if (!lostMove) return;
                await move.mutateAsync({
                  id: lostMove.dealId,
                  stageId: lostMove.stageId,
                  lostReason,
                });
                setLostMove(null);
              }}
            >
              Проиграна
            </button>
          </div>
        </div>
      </Modal>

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

      {openDeal && (
        <Modal
          open
          onClose={() => setOpenDeal(null)}
          title="Сделка"
          size="wide"
        >
          <DealDetails dealId={openDeal} onClose={() => setOpenDeal(null)} />
        </Modal>
      )}
    </div>
  );
}

/** Точка-индикатор оплаты: зелёная — оплачено, янтарная — частично, красная — нет */
function PaymentDot({
  amount,
  payments,
}: {
  amount: number;
  payments?: Payment[];
}) {
  const paid = (payments ?? []).reduce((acc, p) => acc + p.amount, 0);
  const st = paymentStatus(amount, paid);
  return (
    <span
      className={clsx(
        "h-1.5 w-1.5 shrink-0 rounded-full",
        st.tone === "paid"
          ? "bg-emerald-500"
          : st.tone === "partial"
            ? "bg-accent-500"
            : "bg-rose-500",
      )}
      title={`Оплата: ${st.label.toLowerCase()}`}
    />
  );
}
