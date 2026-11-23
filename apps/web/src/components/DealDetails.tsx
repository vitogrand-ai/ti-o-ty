import { WorkshopCosts } from "./Revision9";
import {
  LOST_REASONS,
  LOYALTY_DEFAULTS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  dueTotal,
  careRedeemLimit,
  isCareCleaning,
  subtotalOf,
  paidTotal,
  type PaymentMethod,
} from "@crmbase/shared";
import clsx from "clsx";
import { useState } from "react";
import {
  date,
  dateMaybeTime,
  dateTime,
  money,
  num,
  paymentStatus,
} from "../lib/format";
import {
  useAddPayment,
  useDeal,
  useDeleteDeal,
  useLoyalty,
  useMoveDealStage,
  usePipelines,
  useRedeemLoyalty,
  useSaveTask,
  useUpdateTask,
  useIssueDealLink,
} from "../lib/queries";
import { toast } from "../lib/toast";
import { ApiError } from "../lib/api";
import type { Deal } from "../lib/types";
import { useAuth } from "../lib/auth";
import { ConfirmDialog, Modal } from "./Modal";
import { DealAct } from "./DealAct";
import { DealFiles, dealItemLabel, dealItemLabels } from "./DealFiles";
import { DealLabels } from "./DealLabels";
import { DealPublicLink } from "./DealPublicLink";
import { DealReceipt } from "./DealReceipt";
import { DealConversations } from "./DealConversations";
import { useFeature } from "../lib/queries7";
import { Loading, SourceTag, StageBadge } from "./ui";
import { WorkshopPanel } from "./Workshop";
import { DealForm } from "../pages/forms/DealForm";

/** Карточка сделки: этап, позиции, оплаты, задачи. */
export function DealDetails({
  dealId,
  onClose,
}: {
  dealId: string;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const dealQ = useDeal(dealId);
  const pipelines = usePipelines();
  const move = useMoveDealStage();
  const addPayment = useAddPayment();
  const addTask = useSaveTask();
  const updateTask = useUpdateTask();
  const removeDeal = useDeleteDeal();
  const issueLink = useIssueDealLink();

  const [editOpen, setEditOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [actOpen, setActOpen] = useState(false);
  // Доработка 7: печать этикеток со штрих-кодами изделий
  const [labelsOpen, setLabelsOpen] = useState(false);
  const hasBarcodes = useFeature("barcodes");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lostFor, setLostFor] = useState<string | null>(null); // stageId для LOST
  const [lostReason, setLostReason] = useState(LOST_REASONS[0]);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("CASH");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");

  const deal = dealQ.data;
  if (dealQ.isLoading || !deal) return <Loading />;

  const stages =
    pipelines.data?.find((p) => p.id === deal.pipelineId)?.stages ?? [];
  const paid = paidTotal(deal.payments ?? []);
  const due = dueTotal(deal.amount, paid);
  const payState = paymentStatus(deal.amount, paid);
  const canDelete = user?.role === "ADMIN" || user?.role === "DIRECTOR";

  // Шкала этапов (как в Битрикс24): рабочие этапы + финальные кнопки
  const openStages = stages.filter((s) => s.kind === "OPEN");
  const wonStage = stages.find((s) => s.kind === "WON");
  const lostStage = stages.find((s) => s.kind === "LOST");
  const isClosed = deal.stage != null && deal.stage.kind !== "OPEN";
  const curIdx = openStages.findIndex((s) => s.id === deal.stageId);
  // Дата готовности просрочена, пока заказ не закрыт
  const readyOverdue =
    !isClosed && !!deal.readyAt && new Date(deal.readyAt) < new Date();
  // Маржа: сумма заказа минус сумма подрядчика
  const margin =
    deal.contractorSum != null ? deal.amount - deal.contractorSum : null;

  const changeStage = (stageId: string) => {
    const target = stages.find((s) => s.id === stageId);
    if (!target) return;
    if (target.kind === "LOST") {
      setLostFor(stageId);
      return;
    }
    move.mutate({ id: deal.id, stageId });
  };

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      <div className="min-w-0 space-y-5">
        {/* Шапка: этап + сумма */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {deal.stage && (
              <StageBadge
                name={deal.stage.name}
                kind={deal.stage.kind}
                color={deal.stage.color}
              />
            )}
            {deal.source && (
              <SourceTag name={deal.source.name} color={deal.source.color} />
            )}
          </div>
          <div className="text-right">
            <p className="font-display text-2xl font-semibold">
              {money(deal.amount)}
            </p>
            <p
              className={
                payState.tone === "paid"
                  ? "text-sm text-emerald-600"
                  : payState.tone === "partial"
                    ? "text-sm text-amber-600"
                    : "text-sm text-ink-900/45"
              }
            >
              {payState.label}
              {paid > 0 && due > 0 && ` · остаток ${money(due)}`}
            </p>
          </div>
        </div>

        {/* Шкала этапов (как в Битрикс24): клик — перевод на этап */}
        <div>
          <div className="flex items-center gap-1">
            {openStages.map((s, i) => {
              const reached = isClosed || (curIdx >= 0 && i <= curIdx);
              const active = s.id === deal.stageId;
              const fill = isClosed
                ? deal.stage?.kind === "WON"
                  ? wonStage?.color || "#12B76A"
                  : lostStage?.color || "#F04438"
                : s.color || "#3d47f0";
              return (
                <button
                  key={s.id}
                  type="button"
                  title={s.name}
                  disabled={move.isPending || active}
                  onClick={() => changeStage(s.id)}
                  className={clsx(
                    "h-7 min-w-0 flex-1 rounded-md px-1.5 text-[11px] font-medium leading-none transition-[opacity,transform] duration-150",
                    reached
                      ? "text-white"
                      : "bg-sand-100 text-ink-900/40 hover:bg-sand-200",
                    !active && "hover:-translate-y-px",
                  )}
                  style={
                    reached
                      ? { backgroundColor: fill, opacity: active ? 1 : 0.55 }
                      : undefined
                  }
                >
                  <span className="block truncate">{s.name}</span>
                </button>
              );
            })}
            {wonStage && (
              <button
                type="button"
                disabled={move.isPending || deal.stageId === wonStage.id}
                onClick={() => changeStage(wonStage.id)}
                className={clsx(
                  "h-7 shrink-0 rounded-md px-2.5 text-[11px] font-semibold leading-none transition-[opacity,transform] duration-150",
                  deal.stageId === wonStage.id
                    ? "bg-emerald-500 text-white"
                    : "bg-emerald-500/10 text-emerald-600 hover:-translate-y-px hover:bg-emerald-500/20",
                )}
              >
                {wonStage.name}
              </button>
            )}
            {lostStage && (
              <button
                type="button"
                disabled={move.isPending || deal.stageId === lostStage.id}
                onClick={() => changeStage(lostStage.id)}
                className={clsx(
                  "h-7 shrink-0 rounded-md px-2.5 text-[11px] font-semibold leading-none transition-[opacity,transform] duration-150",
                  deal.stageId === lostStage.id
                    ? "bg-rose-500 text-white"
                    : "bg-rose-500/10 text-rose-600 hover:-translate-y-px hover:bg-rose-500/20",
                )}
              >
                {lostStage.name}
              </button>
            )}
          </div>
        </div>

        <WorkshopCosts dealId={deal.id} />
        {/* Основные атрибуты */}
        <div className="grid gap-3 rounded-xl bg-sand-50 p-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
          <p>
            <span className="text-ink-900/45">Клиент: </span>
            <span className="font-medium">{deal.client?.name}</span>
            {deal.client?.phone && (
              <span className="text-ink-900/45"> · {deal.client.phone}</span>
            )}
          </p>
          <p>
            <span className="text-ink-900/45">Ответственный: </span>
            {deal.owner?.name ?? "—"}
          </p>
          <p>
            <span className="text-ink-900/45">Создана: </span>
            {date(deal.createdAt)}
          </p>
          <p>
            <span className="text-ink-900/45">Ожидаемое закрытие: </span>
            {deal.expectedCloseDate ? date(deal.expectedCloseDate) : "—"}
          </p>
          {deal.lostReason && (
            <p className="text-rose-600 sm:col-span-2 xl:col-span-3">
              Причина отказа: {deal.lostReason}
            </p>
          )}
          {deal.notes && (
            <p className="sm:col-span-2 xl:col-span-3">{deal.notes}</p>
          )}
        </div>

        {/* Заказ: изделие, доставка/выдача, готовность (поля как в Битрикс24) */}
        <div>
          <span className="label">Заказ</span>
          <div className="grid gap-x-4 gap-y-2 rounded-xl bg-sand-50 p-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Изделие" value={deal.itemName} />
            <Field label="Категория изделия" value={deal.itemCategory} />
            <Field label="Категория работ" value={deal.workCategory} />
            <Field label="Тип оплаты" value={deal.paymentType} />
            <Field label="Тип доставки" value={deal.deliveryType} />
            <Field label="Адрес доставки" value={deal.deliveryAddress} />
            <Field
              label="Дата и время вывоза"
              value={deal.pickupAt ? dateMaybeTime(deal.pickupAt) : null}
            />
            <Field
              label="Стоимость вывоза"
              value={deal.pickupCost ? money(deal.pickupCost) : null}
            />
            <Field
              label="Дата и время доставки"
              value={deal.deliveryAt ? dateMaybeTime(deal.deliveryAt) : null}
            />
            <Field
              label="Стоимость доставки"
              value={deal.deliveryCost ? money(deal.deliveryCost) : null}
            />
            <p>
              <span className="text-ink-900/45">Дата готовности: </span>
              {deal.readyAt ? (
                <span
                  className={
                    readyOverdue ? "font-semibold text-rose-600" : "font-medium"
                  }
                >
                  {date(deal.readyAt)}
                  {readyOverdue && " · просрочена"}
                </span>
              ) : (
                <span className="text-ink-900/30">не заполнено</span>
              )}
            </p>
            <Field label="Тип выдачи" value={deal.issueType} />
            <Field label="Взять отзыв" value={deal.askReview ? "Да" : null} />
          </div>
        </div>

        {/* Подрядчик (цех) */}
        <div>
          <span className="label">Подрядчик</span>
          <div className="grid gap-x-4 gap-y-2 rounded-xl bg-sand-50 p-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
            <Field label="Подрядчик" value={deal.contractorName} />
            <Field label="№ заказа подрядчика" value={deal.contractorOrderNo} />
            <Field label="Мастер" value={deal.masterName} />
            <Field
              label="Сумма подрядчика"
              value={
                deal.contractorSum != null ? money(deal.contractorSum) : null
              }
            />
            {margin != null && (
              <p className="sm:col-span-2">
                <span className="text-ink-900/45">Маржа: </span>
                <span
                  className={clsx(
                    "font-semibold",
                    margin >= 0 ? "text-emerald-600" : "text-rose-600",
                  )}
                >
                  {money(margin)}
                </span>
              </p>
            )}
          </div>
        </div>

        {/* Позиции: что за изделие, какого цвета и что с ним делаем.
          Нумерация — как в акте и квитанции (доработка 6, п. 12) */}
        {!!deal.items?.length && (
          <div>
            <span className="label">Позиции</span>
            <div className="overflow-x-auto rounded-xl border border-sand-200">
              <table className="w-full text-sm">
                <tbody>
                  {deal.items.map((i, idx) => (
                    <tr
                      key={i.id}
                      className="border-b border-sand-100 last:border-0"
                    >
                      <td className="w-8 px-3 py-2 align-top font-mono text-xs text-ink-900/35">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2">
                        <span className="block font-medium">
                          {dealItemLabel(i) || deal.itemName || "Изделие"}
                          <span className="block text-xs font-normal text-ink-900/60">
                            {[
                              i.selfCleaned && "Самостоятельно чистили",
                              i.repaired && "Ранее ремонтировали",
                              i.painted && "Ранее красили",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="block text-xs text-ink-900/55">
                          {i.product?.name ?? "—"}
                          {i.note ? ` · ${i.note}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right align-top text-ink-900/50">
                        {i.quantity} × {money(i.price)}
                      </td>
                      <td className="px-3 py-2 text-right align-top font-semibold">
                        {money(i.lineTotal)}
                      </td>
                    </tr>
                  ))}
                  {deal.discount > 0 && (
                    <tr>
                      <td />
                      <td className="px-3 py-2 text-ink-900/50">Скидка</td>
                      <td />
                      <td className="px-3 py-2 text-right text-rose-600">
                        −{money(deal.discount)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Оплаты */}
        <div>
          <span className="label">Оплаты</span>

          {(deal.payments ?? []).map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between border-b border-sand-100 py-1.5 text-sm last:border-0"
            >
              <span className="text-ink-900/60">
                {dateTime(p.paidAt)} · {PAYMENT_METHOD_LABELS[p.method]}
                {p.note ? ` · ${p.note}` : ""}
              </span>
              <span className="font-semibold text-emerald-600">
                +{money(p.amount)}
              </span>
            </div>
          ))}
          <div className="mt-2 flex gap-2">
            <input
              aria-label="Сумма оплаты"
              className="input flex-1"
              inputMode="decimal"
              placeholder="Сумма"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
            />
            <select
              aria-label="Способ оплаты"
              className="input w-40"
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-outline"
              disabled={addPayment.isPending || !(Number(payAmount) > 0)}
              onClick={async () => {
                await addPayment.mutateAsync({
                  dealId: deal.id,
                  data: {
                    amount: Number(payAmount),
                    method: payMethod,
                    note: "",
                  },
                });
                setPayAmount("");
                toast("Оплата добавлена");
              }}
            >
              Внести
            </button>
          </div>
        </div>

        {/* Оплата бонусами: списание в счёт заказа */}
        <RedeemBonuses deal={deal} />

        {/* Задачи по сделке */}
        <div>
          <span className="label">Задачи</span>
          {(deal.tasks ?? []).map((t) => (
            <label
              key={t.id}
              className="flex items-center gap-2 py-1 text-sm text-ink-900/80"
            >
              <input
                type="checkbox"
                checked={t.done}
                onChange={(e) =>
                  updateTask.mutate({
                    id: t.id,
                    data: { done: e.target.checked },
                  })
                }
              />
              <span className={t.done ? "line-through opacity-50" : ""}>
                {t.title}
                {t.dueDate && (
                  <span className="ml-1.5 text-xs text-ink-900/40">
                    до {date(t.dueDate)}
                  </span>
                )}
              </span>
            </label>
          ))}
          <div className="mt-2 flex gap-2">
            <input
              aria-label="Новая задача"
              className="input flex-1"
              placeholder="Например: перезвонить"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
            />
            <input
              aria-label="Срок задачи"
              type="date"
              className="input w-40"
              value={taskDue}
              onChange={(e) => setTaskDue(e.target.value)}
            />
            <button
              type="button"
              className="btn-outline"
              disabled={addTask.isPending || taskTitle.trim().length < 2}
              onClick={async () => {
                await addTask.mutateAsync({
                  title: taskTitle.trim(),
                  dealId: deal.id,
                  clientId: deal.clientId,
                  ...(taskDue ? { dueDate: new Date(taskDue) } : {}),
                } as never);
                setTaskTitle("");
                setTaskDue("");
              }}
            >
              Добавить
            </button>
          </div>
        </div>

        {/* Светофор цеха — появляется, когда заказ дошёл до цеха */}
        {deal.stage?.isWorkshop && <WorkshopPanel dealId={deal.id} />}

        {/* Файлы: фото изделия «до/после» и документы */}
        <DealFiles
          dealId={deal.id}
          attachments={deal.attachments ?? []}
          itemLabels={dealItemLabels(deal.items)}
        />

        {/* Публичная страница заказа — ссылка клиенту */}
        <DealPublicLink deal={deal} />

        {/* Действия */}
        <div className="flex justify-between gap-2 border-t border-sand-200 pt-4">
          {canDelete ? (
            <button
              type="button"
              className="btn-ghost text-rose-600"
              onClick={() => setConfirmDelete(true)}
            >
              Удалить
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-outline"
              disabled={issueLink.isPending}
              onClick={async () => {
                try {
                  if (!deal.publicToken) await issueLink.mutateAsync(deal.id);
                  setReceiptOpen(true);
                } catch {
                  toast("Не удалось создать ссылку для QR-кода", "error");
                }
              }}
            >
              🖨 Квитанция
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => setActOpen(true)}
            >
              🖨 Акт
            </button>
            {/* Этикетки — только при включённом модуле штрих-кодов */}
            {hasBarcodes && (
              <button
                type="button"
                className="btn-outline"
                onClick={() => setLabelsOpen(true)}
              >
                🏷 Этикетки
              </button>
            )}
            <button
              type="button"
              className="btn-outline"
              onClick={() => setEditOpen(true)}
            >
              Редактировать
            </button>
          </div>
        </div>

        {receiptOpen && (
          <DealReceipt
            deal={deal}
            paid={paid}
            onClose={() => setReceiptOpen(false)}
          />
        )}

        {actOpen && <DealAct deal={deal} onClose={() => setActOpen(false)} />}

        {labelsOpen && (
          <DealLabels dealId={deal.id} onClose={() => setLabelsOpen(false)} />
        )}

        {/* Причина отказа при переводе в LOST */}
        <Modal
          open={!!lostFor}
          onClose={() => setLostFor(null)}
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
                onClick={() => setLostFor(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn bg-rose-600 text-white hover:bg-rose-700"
                onClick={async () => {
                  if (!lostFor) return;
                  await move.mutateAsync({
                    id: deal.id,
                    stageId: lostFor,
                    lostReason,
                  });
                  setLostFor(null);
                }}
              >
                Проиграна
              </button>
            </div>
          </div>
        </Modal>

        <Modal
          open={editOpen}
          onClose={() => setEditOpen(false)}
          title={`Сделка №${deal.number}`}
          size="wide"
        >
          <DealForm
            deal={deal}
            onSaved={() => setEditOpen(false)}
            onCancel={() => setEditOpen(false)}
          />
        </Modal>

        <ConfirmDialog
          open={confirmDelete}
          title="Удалить сделку?"
          message={`Сделка №${deal.number} «${deal.title}» будет удалена вместе с позициями и оплатами.`}
          onCancel={() => setConfirmDelete(false)}
          loading={removeDeal.isPending}
          onConfirm={async () => {
            await removeDeal.mutateAsync(deal.id);
            setConfirmDelete(false);
            toast("Сделка удалена");
            onClose();
          }}
        />
      </div>
      <aside className="min-w-0 lg:sticky lg:top-0 lg:self-start">
        <DealConversations dealId={deal.id} />
      </aside>
    </div>
  );
}

/** Строка «метка: значение» с заглушкой «не заполнено» (как в Битрикс24) */
function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <p>
      <span className="text-ink-900/45">{label}: </span>
      {value ? (
        <span className="font-medium">{value}</span>
      ) : (
        <span className="text-ink-900/30">не заполнено</span>
      )}
    </p>
  );
}

/**
 * Оплата бонусами: показывает баланс клиента и максимум к списанию
 * (не больше половины заказа — правило программы лояльности).
 */
export function RedeemBonuses({ deal }: { deal: Deal }) {
  const dealId = deal.id,
    clientId = deal.clientId,
    total = deal.amount;
  const [cleaningBase, setCleaningBase] = useState("");
  const info = useLoyalty(clientId);
  const redeem = useRedeemLoyalty();
  const [amount, setAmount] = useState("");

  const data = info.data;
  if (!data?.enrolled || !data.account) return null;

  const settings = { ...LOYALTY_DEFAULTS, ...data.settings };
  const items = deal.items ?? [];
  const subtotal = items.length ? subtotalOf(items) : total;
  const cleaningSubtotal = items.length
    ? subtotalOf(
        items.filter((i) =>
          isCareCleaning(i.product?.category, settings.cleaningCategoryIds),
        ),
      )
    : deal.workCategory === "Химчистка"
      ? subtotal
      : 0;
  const manualRequired =
    deal.discount > 0 &&
    cleaningSubtotal > 0 &&
    cleaningSubtotal < subtotal &&
    settings.cleaningDiscountRule === "MANUAL";
  const result = careRedeemLimit({
    total,
    subtotal,
    cleaningSubtotal,
    discount: deal.discount,
    balance: data.account.balance,
    paid: paidTotal(deal.payments ?? []),
    bonusPaid: paidTotal(
      (deal.payments ?? []).filter((p) => p.method === "BONUS"),
    ),
    settings,
    ...(cleaningBase.trim() ? { manualBase: Number(cleaningBase) } : {}),
  });
  const limit = result.limit;

  return (
    <div>
      <span className="label">Оплата бонусами</span>
      <div className="rounded-xl border border-sand-200 px-4 py-3">
        <p className="text-sm">
          На счету{" "}
          <span className="font-semibold">{num(data.account.balance)}</span>{" "}
          бонусов · доступно к списанию{" "}
          <span className="font-semibold">{num(limit)}</span>
        </p>
        {manualRequired && (
          <label className="mt-2 block text-xs">
            Согласованная стоимость химчистки после скидки, ₽
            <input
              className="input mt-1"
              type="number"
              min="0"
              max={Math.min(cleaningSubtotal, total)}
              step="0.01"
              value={cleaningBase}
              onChange={(e) => setCleaningBase(e.target.value)}
            />
          </label>
        )}
        {limit > 0 ? (
          <div className="mt-2 flex gap-2">
            <input
              aria-label="Сколько бонусов списать"
              className="input flex-1"
              inputMode="numeric"
              placeholder={`до ${limit}`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button
              type="button"
              className="btn-outline"
              disabled={
                redeem.isPending ||
                !(Number(amount) > 0) ||
                Number(amount) > limit
              }
              onClick={async () => {
                try {
                  const res = await redeem.mutateAsync({
                    dealId,
                    amount: Math.trunc(Number(amount)),
                    ...(manualRequired
                      ? { cleaningBase: Number(cleaningBase) }
                      : {}),
                  });
                  setAmount("");
                  toast(`Списано ${num(res.redeemed)} бонусов`);
                } catch (e) {
                  toast(
                    e instanceof ApiError ? e.message : "Не удалось списать",
                    "error",
                  );
                }
              }}
            >
              Списать
            </button>
          </div>
        ) : (
          <p className="mt-1 text-xs text-ink-900/40">
            {result.needsManualBase
              ? "Подтвердите стоимость химчистки после скидки."
              : "Лимит химчистки исчерпан, нет подходящих услуг или заказ уже оплачен."}
          </p>
        )}
      </div>
    </div>
  );
}
