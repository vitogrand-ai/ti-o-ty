/**
 * Склад расходников (доработка 7, модуль 5): химия, краски и фурнитура.
 * Три вкладки — «Остатки» (кто на исходе и сколько стоит запас), «Движения»
 * (журнал прихода/списания/инвентаризации) и «Нормы списания» (сколько
 * расходника уходит на услугу — по ним материалы списываются автоматически
 * при выдаче заказа).
 */
import {
  MATERIAL_UNITS,
  STOCK_MOVE_LABELS,
  materialInput,
  materialNormInput,
  stockMoveInput,
  type MaterialInput,
  type MaterialNormInput,
  type StockMoveInput,
} from "@crmbase/shared";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { FeatureGate } from "../components/FeatureGate";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import { PeriodFilter, usePeriodFilter } from "../components/PeriodFilter";
import { EmptyState, Loading, PageHeader, StatCard } from "../components/ui";
import { ApiError } from "../lib/api";
import { dateTime, money, num } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import { useProducts } from "../lib/queries";
import {
  useAddStockMove,
  useDeleteMaterial,
  useDeleteNorm,
  useMaterialNorms,
  useMaterials,
  useSaveMaterial,
  useSaveNorm,
  useStockMoves,
  useStockSummary,
} from "../lib/queries7";
import { toast } from "../lib/toast";
import type { MaterialRow, StockMoveRow } from "../lib/types7";

export function MaterialsPage() {
  return (
    <FeatureGate feature="materials">
      <MaterialsScreen />
    </FeatureGate>
  );
}

// ───────────────────────── Вкладки раздела ─────────────────────────

type Tab = "stock" | "moves" | "norms";

const TABS: { key: Tab; label: string }[] = [
  { key: "stock", label: "Остатки" },
  { key: "moves", label: "Движения" },
  { key: "norms", label: "Нормы списания" },
];

function MaterialsScreen() {
  const [tab, setTab] = useState<Tab>("stock");
  const [formMaterial, setFormMaterial] = useState<
    MaterialRow | null | undefined
  >();

  return (
    <div>
      <PageHeader
        title="Склад"
        subtitle="Химия, краски и фурнитура: остатки, поступления и списание по нормам"
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setFormMaterial(null)}
          >
            + Расходник
          </button>
        }
      />

      <div className="mb-5 flex flex-wrap gap-1 rounded-xl bg-sand-100 p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={clsx(
              "rounded-lg px-4 py-2 text-sm font-semibold transition-colors",
              tab === t.key
                ? "bg-white text-ink-900 shadow-sm"
                : "text-ink-900/50 hover:text-ink-900/80",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "stock" && <StockTab onEdit={setFormMaterial} />}
      {tab === "moves" && <MovesTab />}
      {tab === "norms" && <NormsTab />}

      <Modal
        open={formMaterial !== undefined}
        onClose={() => setFormMaterial(undefined)}
        title={formMaterial ? "Расходник" : "Новый расходник"}
      >
        <MaterialForm
          material={formMaterial}
          onDone={() => setFormMaterial(undefined)}
        />
      </Modal>
    </div>
  );
}

// ───────────────────────────── Остатки ─────────────────────────────

function StockTab({
  onEdit,
}: {
  onEdit: (m: MaterialRow | null | undefined) => void;
}) {
  const filter = usePeriodFilter("month");
  const summary = useStockSummary(filter.period);
  const [q, setQ] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const materials = useMaterials({
    q: q || undefined,
    low: onlyLow || undefined,
    active: showHidden ? "all" : undefined,
  });
  const removeMaterial = useDeleteMaterial();
  const [toDelete, setToDelete] = useState<MaterialRow | null>(null);
  const [moveFor, setMoveFor] = useState<{
    material: MaterialRow;
    type: "IN" | "OUT" | "ADJUST";
  } | null>(null);

  const rows = materials.data ?? [];
  const s = summary.data;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label="Поиск"
            className="input max-w-xs"
            placeholder="Поиск: название, артикул…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label className="flex items-center gap-2 text-sm text-ink-900/60">
            <input
              type="checkbox"
              checked={onlyLow}
              onChange={(e) => setOnlyLow(e.target.checked)}
            />
            только на исходе
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-900/60">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)}
            />
            показывать скрытые
          </label>
        </div>
        <PeriodFilter state={filter} />
      </div>

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Закуплено за период"
          value={money(s?.purchased ?? 0)}
          hint="сумма приходов"
        />
        <StatCard
          label="Списано за период"
          value={`${num(s?.writtenOffQty ?? 0)} ед.`}
          hint="по всем расходникам сразу"
          accent="amber"
        />
        <StatCard
          label="Стоимость списанного"
          value={money(s?.writtenOffCost ?? 0)}
          hint="по текущим ценам расходников"
          accent="rose"
        />
      </div>

      {materials.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title={onlyLow ? "На исходе ничего нет" : "Склад пуст"}
          hint={
            onlyLow
              ? "У расходников с порогом закупки пока достаточный остаток."
              : "Добавьте химию, краски или фурнитуру, чтобы вести остатки и списывать их по нормам."
          }
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[780px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Название</th>
                <th className="px-4 py-3">Артикул</th>
                <th className="px-4 py-3 text-right">Остаток</th>
                <th className="px-4 py-3 text-right">Порог</th>
                <th className="px-4 py-3 text-right">Цена</th>
                <th className="px-4 py-3 text-right">Стоимость остатка</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr
                  key={m.id}
                  className={clsx(
                    "border-b border-sand-100 last:border-0",
                    m.low
                      ? "bg-amber-50/70 hover:bg-amber-50"
                      : "hover:bg-sand-50",
                  )}
                >
                  <td className="px-4 py-3 font-medium">
                    {m.name}
                    {m.low && (
                      <span className="badge ml-2 bg-amber-100 text-amber-700">
                        на исходе
                      </span>
                    )}
                    {!m.active && (
                      <span className="ml-2 rounded-full bg-sand-200 px-2 py-0.5 text-[11px] text-ink-900/50">
                        скрыт
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-900/45">
                    {m.sku ?? "—"}
                  </td>
                  <td
                    className={clsx(
                      "px-4 py-3 text-right font-semibold tabular-nums",
                      m.low && "text-amber-700",
                    )}
                  >
                    {num(m.quantity)} {m.unit}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-900/50">
                    {num(m.minQuantity)} {m.unit}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {money(m.price)}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {money(m.quantity * m.price)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setMoveFor({ material: m, type: "IN" })}
                    >
                      Приход
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setMoveFor({ material: m, type: "OUT" })}
                    >
                      Списать
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() =>
                        setMoveFor({ material: m, type: "ADJUST" })
                      }
                    >
                      Инвентаризация
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => onEdit(m)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs text-rose-600"
                      onClick={() => setToDelete(m)}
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

      {moveFor && (
        <StockMoveModal
          material={moveFor.material}
          type={moveFor.type}
          onClose={() => setMoveFor(null)}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить расходник?"
        message={`«${toDelete?.name}» пропадёт со склада вместе с историей движений. Если он просто закончился навсегда — снимите галочку «активен» в карточке вместо удаления.`}
        onCancel={() => setToDelete(null)}
        loading={removeMaterial.isPending}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removeMaterial.mutateAsync(toDelete.id);
            toast("Расходник удалён");
          } catch (e) {
            toast(
              e instanceof ApiError ? e.message : "Не удалось удалить",
              "error",
            );
          } finally {
            setToDelete(null);
          }
        }}
      />
    </div>
  );
}

function MaterialForm({
  material,
  onDone,
}: {
  material?: MaterialRow | null;
  onDone: () => void;
}) {
  const save = useSaveMaterial();
  const [values, setValues] = useState({
    name: material?.name ?? "",
    sku: material?.sku ?? "",
    unit: material?.unit ?? MATERIAL_UNITS[0],
    minQuantity: material ? String(material.minQuantity) : "0",
    price: material ? String(material.price) : "0",
    note: material?.note ?? "",
    active: material?.active ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  const set = (k: keyof typeof values, v: string | boolean) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(undefined);
    const parsed = materialInput.safeParse({
      ...values,
      minQuantity: Number(values.minQuantity),
      price: Number(values.price),
    } as MaterialInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ id: material?.id, data: parsed.data });
      toast(material ? "Расходник обновлён" : "Расходник добавлен");
      onDone();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
      else toast("Не удалось сохранить", "error");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FormErrors errors={errors} apiError={apiError} />

      <div>
        <label className="label" htmlFor="mf-name">
          Название *
        </label>
        <input
          id="mf-name"
          className="input"
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
        />
        <FieldError msg={errors.name} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="mf-unit">
            Единица
          </label>
          <select
            id="mf-unit"
            className="input"
            value={values.unit}
            onChange={(e) => set("unit", e.target.value)}
          >
            {MATERIAL_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="mf-min">
            Порог закупки
          </label>
          <input
            id="mf-min"
            className="input"
            inputMode="decimal"
            value={values.minQuantity}
            onChange={(e) => set("minQuantity", e.target.value)}
          />
          <FieldError msg={errors.minQuantity} />
        </div>
        <div>
          <label className="label" htmlFor="mf-price">
            Цена, ₽
          </label>
          <input
            id="mf-price"
            className="input"
            inputMode="decimal"
            value={values.price}
            onChange={(e) => set("price", e.target.value)}
          />
          <FieldError msg={errors.price} />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="mf-sku">
          Артикул
        </label>
        <input
          id="mf-sku"
          className="input"
          value={values.sku}
          onChange={(e) => set("sku", e.target.value)}
        />
      </div>

      <div>
        <label className="label" htmlFor="mf-note">
          Примечание
        </label>
        <textarea
          id="mf-note"
          className="input min-h-16"
          value={values.note}
          onChange={(e) => set("note", e.target.value)}
        />
      </div>

      <p className="text-xs text-ink-900/40">
        Остаток в этой форме не меняется — приход, списание и инвентаризацию
        проводите движением по расходнику на вкладке «Остатки».
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.active}
          onChange={(e) => set("active", e.target.checked)}
        />
        активен (доступен для движений и норм списания)
      </label>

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

function StockMoveModal({
  material,
  type,
  onClose,
}: {
  material: MaterialRow;
  type: "IN" | "OUT" | "ADJUST";
  onClose: () => void;
}) {
  const addMove = useAddStockMove();
  const [quantity, setQuantity] = useState(
    type === "ADJUST" ? String(material.quantity) : "",
  );
  const [price, setPrice] = useState(
    type === "IN" ? String(material.price) : "",
  );
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  const qtyLabel = type === "ADJUST" ? "Фактический остаток" : "Количество";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(undefined);
    const parsed = stockMoveInput.safeParse({
      materialId: material.id,
      type,
      quantity: Number(quantity),
      price: type === "IN" && price ? Number(price) : undefined,
      note,
    } as StockMoveInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await addMove.mutateAsync(parsed.data);
      toast(
        `«${material.name}»: ${STOCK_MOVE_LABELS[type].toLowerCase()} проведено`,
      );
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
      else toast("Не удалось провести движение", "error");
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${STOCK_MOVE_LABELS[type]}: ${material.name}`}
    >
      <form onSubmit={submit} className="space-y-4">
        <FormErrors errors={errors} apiError={apiError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="mv-qty">
              {qtyLabel}, {material.unit} *
            </label>
            <input
              id="mv-qty"
              className="input"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
            <FieldError msg={errors.quantity} />
          </div>
          {type === "IN" && (
            <div>
              <label className="label" htmlFor="mv-price">
                Цена за {material.unit}, ₽
              </label>
              <input
                id="mv-price"
                className="input"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
          )}
        </div>
        <div>
          <label className="label" htmlFor="mv-note">
            Примечание
          </label>
          <textarea
            id="mv-note"
            className="input min-h-16"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={addMove.isPending}
          >
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ───────────────────────────── Движения ─────────────────────────────

function MoveTypeBadge({ type }: { type: StockMoveRow["type"] }) {
  const cls =
    type === "IN"
      ? "bg-emerald-100 text-emerald-700"
      : type === "OUT"
        ? "bg-rose-100 text-rose-700"
        : "bg-amber-100 text-amber-700";
  return <span className={clsx("badge", cls)}>{STOCK_MOVE_LABELS[type]}</span>;
}

function MovesTab() {
  const filter = usePeriodFilter("month");
  const [type, setType] = useState("");
  const moves = useStockMoves({ ...filter.period, type: type || undefined });
  const rows = moves.data ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="Тип движения"
          className="input w-52"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="">Все типы</option>
          <option value="IN">Поступление</option>
          <option value="OUT">Списание</option>
          <option value="ADJUST">Инвентаризация</option>
        </select>
        <PeriodFilter state={filter} />
      </div>

      {moves.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Движений пока нет"
          hint="Приход, списание и инвентаризация появятся здесь по мере работы со складом."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Дата</th>
                <th className="px-4 py-3">Расходник</th>
                <th className="px-4 py-3">Тип</th>
                <th className="px-4 py-3 text-right">Количество</th>
                <th className="px-4 py-3 text-right">Цена</th>
                <th className="px-4 py-3">Заказ</th>
                <th className="px-4 py-3">Кто провёл</th>
                <th className="px-4 py-3">Примечание</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((mv) => (
                <tr
                  key={mv.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="whitespace-nowrap px-4 py-3">
                    {dateTime(mv.createdAt)}
                  </td>
                  <td className="px-4 py-3">{mv.material?.name ?? "—"}</td>
                  <td className="px-4 py-3">
                    <MoveTypeBadge type={mv.type} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {num(mv.quantity)} {mv.material?.unit}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {mv.price != null ? money(mv.price) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    {mv.deal ? (
                      <Link
                        to="/deals"
                        search={{ open: mv.deal.id }}
                        className="text-brand-600 transition-colors hover:text-brand-700 hover:underline"
                      >
                        №{mv.deal.number}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {mv.author ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-ink-900/50">{mv.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Нормы списания ─────────────────────────

function NormsTab() {
  const norms = useMaterialNorms();
  const products = useProducts();
  const materials = useMaterials();
  const saveNorm = useSaveNorm();
  const removeNorm = useDeleteNorm();

  const [productId, setProductId] = useState("");
  const [materialId, setMaterialId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const services = (products.data ?? []).filter((p) => p.type === "SERVICE");
  const rows = norms.data ?? [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = materialNormInput.safeParse({
      productId,
      materialId,
      quantity: Number(quantity),
    } as MaterialNormInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await saveNorm.mutateAsync(parsed.data);
      toast("Норма добавлена");
      setProductId("");
      setMaterialId("");
      setQuantity("");
    } catch (err) {
      toast(
        err instanceof ApiError ? err.message : "Не удалось сохранить норму",
        "error",
      );
    }
  }

  return (
    <div>
      <div className="card mb-6 p-5">
        <h2 className="text-lg font-semibold">Новая норма</h2>
        <p className="mb-4 text-sm text-ink-900/50">
          По этим нормам расходники списываются со склада автоматически при
          выдаче заказа — вносить каждое списание вручную не нужно.
        </p>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px]">
            <label className="label" htmlFor="nf-product">
              Услуга
            </label>
            <select
              id="nf-product"
              className="input"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            >
              <option value="">— выберите услугу —</option>
              {services.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <FieldError msg={errors.productId} />
          </div>
          <div className="min-w-[200px]">
            <label className="label" htmlFor="nf-material">
              Расходник
            </label>
            <select
              id="nf-material"
              className="input"
              value={materialId}
              onChange={(e) => setMaterialId(e.target.value)}
            >
              <option value="">— выберите расходник —</option>
              {(materials.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <FieldError msg={errors.materialId} />
          </div>
          <div className="w-32">
            <label className="label" htmlFor="nf-qty">
              Норма
            </label>
            <input
              id="nf-qty"
              className="input"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
            <FieldError msg={errors.quantity} />
          </div>
          <button
            type="submit"
            className="btn-primary"
            disabled={saveNorm.isPending}
          >
            Добавить
          </button>
        </form>
      </div>

      {norms.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Норм пока нет"
          hint="Добавьте нормы списания, чтобы расходники уходили со склада автоматически при выдаче заказа."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Услуга</th>
                <th className="px-4 py-3">Расходник</th>
                <th className="px-4 py-3 text-right">Норма</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => (
                <tr
                  key={n.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="px-4 py-3">{n.product?.name ?? "—"}</td>
                  <td className="px-4 py-3">{n.material?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {num(n.quantity)} {n.material?.unit}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs text-rose-600"
                      onClick={() => removeNorm.mutate(n.id)}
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
    </div>
  );
}
