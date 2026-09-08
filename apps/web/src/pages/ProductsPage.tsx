import {
  PRODUCT_TYPE_LABELS,
  type ProductInput,
  productInput,
} from "@crmbase/shared";
import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { FieldError, FormErrors } from "../components/FormErrors";
import { ConfirmDialog, Modal } from "../components/Modal";
import { EmptyState, Loading, PageHeader } from "../components/ui";
import { ApiError } from "../lib/api";
import { money, num } from "../lib/format";
import { zodErrorMap } from "../lib/form";
import {
  useCategories,
  useDeleteProduct,
  useProducts,
  useSaveProduct,
} from "../lib/queries";
import { toast } from "../lib/toast";
import type { Product } from "../lib/types";

export function ProductsPage() {
  const search = useSearch({ from: "/products" });
  const [q, setQ] = useState(search.q ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [formProduct, setFormProduct] = useState<Product | null | undefined>();
  const [toDelete, setToDelete] = useState<Product | null>(null);

  const categories = useCategories();
  const products = useProducts({
    search: q || undefined,
    categoryId: categoryId || undefined,
    active: showHidden ? "all" : undefined,
  });
  const removeProduct = useDeleteProduct();

  return (
    <div>
      <PageHeader
        title="Каталог"
        subtitle={`${num((products.data ?? []).length)} товаров и услуг`}
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setFormProduct(null)}
          >
            + Позиция
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          aria-label="Поиск"
          className="input max-w-xs"
          placeholder="Поиск: название, артикул…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="Категория"
          className="input w-52"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">Все категории</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-ink-900/60">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => setShowHidden(e.target.checked)}
          />
          показывать скрытые
        </label>
      </div>

      {products.isLoading ? (
        <Loading />
      ) : (products.data ?? []).length === 0 ? (
        <EmptyState
          title="Каталог пуст"
          hint="Добавьте товары или услуги, чтобы использовать их в сделках."
        />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-sand-200 text-left text-xs uppercase tracking-wide text-ink-900/40">
                <th className="px-4 py-3">Название</th>
                <th className="px-4 py-3">Артикул</th>
                <th className="px-4 py-3">Тип</th>
                <th className="px-4 py-3">Категория</th>
                <th className="px-4 py-3 text-right">Цена</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {(products.data ?? []).map((p) => (
                <tr
                  key={p.id}
                  className="border-b border-sand-100 last:border-0 hover:bg-sand-50"
                >
                  <td className="px-4 py-3 font-medium">
                    {p.name}
                    {!p.active && (
                      <span className="ml-2 rounded-full bg-sand-200 px-2 py-0.5 text-[11px] text-ink-900/50">
                        скрыт
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-900/45">
                    {p.sku}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {PRODUCT_TYPE_LABELS[p.type]}
                  </td>
                  <td className="px-4 py-3 text-ink-900/60">
                    {p.category?.name ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">
                    {money(p.price)}
                    {p.unit && (
                      <span className="text-xs text-ink-900/40">/{p.unit}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => setFormProduct(p)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs text-rose-600"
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

      <Modal
        open={formProduct !== undefined}
        onClose={() => setFormProduct(undefined)}
        title={formProduct ? "Позиция каталога" : "Новая позиция"}
      >
        <ProductForm
          product={formProduct}
          onDone={() => setFormProduct(undefined)}
        />
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить позицию?"
        message={`«${toDelete?.name}» будет удалена. Если она уже участвует в сделках — лучше скрыть её (снять галочку «активна»).`}
        onCancel={() => setToDelete(null)}
        loading={removeProduct.isPending}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await removeProduct.mutateAsync(toDelete.id);
            toast("Позиция удалена");
          } finally {
            setToDelete(null);
          }
        }}
      />
    </div>
  );
}

function ProductForm({
  product,
  onDone,
}: {
  product?: Product | null;
  onDone: () => void;
}) {
  const categories = useCategories();
  const save = useSaveProduct();
  const [values, setValues] = useState({
    name: product?.name ?? "",
    sku: product?.sku ?? "",
    type: product?.type ?? "PRODUCT",
    categoryId: product?.categoryId ?? "",
    description: product?.description ?? "",
    price: product ? String(product.price) : "",
    unit: product?.unit ?? "",
    active: product?.active ?? true,
    imageUrl: product?.imageUrl ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();

  const set = (k: keyof typeof values, v: string | boolean) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(undefined);
    const parsed = productInput.safeParse({
      ...values,
      price: Number(values.price),
    } as ProductInput);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync({ id: product?.id, data: parsed.data });
      toast(product ? "Позиция обновлена" : "Позиция создана");
      onDone();
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="pf-name">
          Название *
        </label>
        <input
          id="pf-name"
          className="input"
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
        />
        <FieldError msg={errors.name} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="pf-type">
            Тип
          </label>
          <select
            id="pf-type"
            className="input"
            value={values.type}
            onChange={(e) => set("type", e.target.value)}
          >
            <option value="PRODUCT">Товар</option>
            <option value="SERVICE">Услуга</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pf-price">
            Цена, ₽ *
          </label>
          <input
            id="pf-price"
            className="input"
            inputMode="decimal"
            value={values.price}
            onChange={(e) => set("price", e.target.value)}
          />
          <FieldError msg={errors.price} />
        </div>
        <div>
          <label className="label" htmlFor="pf-unit">
            Ед. изм.
          </label>
          <input
            id="pf-unit"
            className="input"
            placeholder="шт. / час / м²"
            value={values.unit}
            onChange={(e) => set("unit", e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pf-cat">
            Категория
          </label>
          <select
            id="pf-cat"
            className="input"
            value={values.categoryId}
            onChange={(e) => set("categoryId", e.target.value)}
          >
            <option value="">— без категории —</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pf-sku">
            Артикул
          </label>
          <input
            id="pf-sku"
            className="input"
            value={values.sku}
            onChange={(e) => set("sku", e.target.value)}
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="pf-desc">
          Описание
        </label>
        <textarea
          id="pf-desc"
          className="input min-h-16"
          value={values.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.active}
          onChange={(e) => set("active", e.target.checked)}
        />
        активна (видна в каталоге и при добавлении в сделку)
      </label>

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
