import { RedeemBonuses } from "../../components/DealDetails";
import {
  DELIVERY_TYPES,
  DISCOUNT_PRESETS,
  ITEM_CATEGORIES,
  ITEM_SUGGESTIONS,
  ORDER_PAYMENT_TYPES,
  WORK_CATEGORIES,
  dealAmount,
  dealInput,
  itemCategoryFor,
  lineTotal,
  paidTotal,
  round2,
  type DealInput,
} from "@crmbase/shared";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClientPicker } from "../../components/ClientPicker";
import { ColorMultiInput } from "../../components/ColorMultiInput";
import {
  DealFiles,
  dealItemLabel,
  dealItemLabels,
  formatSize,
  type PhotoKind,
} from "../../components/DealFiles";
import { ProductPicker } from "../../components/ProductPicker";
import { FieldError, FormErrors } from "../../components/FormErrors";
import { Modal } from "../../components/Modal";
import { SuggestInput } from "../../components/SuggestInput";
import { ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { money, toDateInput, toDateTimeInput } from "../../lib/format";
import { zodErrorMap } from "../../lib/form";
import {
  useCategories,
  useClients,
  useLoyalty,
  usePartners,
  usePipelines,
  useProducts,
  useSaveDeal,
  useSaveProduct,
  useSources,
  useUploadDealAttachment,
  useStaffDirectory,
} from "../../lib/queries";
import { toast } from "../../lib/toast";
import type { Deal } from "../../lib/types";
import { ClientForm } from "./ClientForm";

const LABELS: Record<string, string> = {
  title: "Название",
  clientId: "Клиент",
  amount: "Сумма",
  discount: "Скидка",
  items: "Позиции",
};

type TabKey = "deal" | "workshop" | "photos";
const TABS: { key: TabKey; label: string }[] = [
  { key: "deal", label: "Сделка" },
  { key: "workshop", label: "Цех" },
  { key: "photos", label: "Фото" },
];

interface ItemRow {
  selfCleaned: boolean;
  repaired: boolean;
  painted: boolean;
  productId: string;
  quantity: string;
  price: string; // пусто — взять из каталога
  note: string; // примечание к позиции (в форме не используется — оно общее на заказ)
  // Изделие этой позиции: в одной сдаче бывает несколько разных вещей
  itemName: string;
  itemColor: string;
  itemBrand: string;
}

/**
 * Миниатюра ещё не загруженного файла: у нового заказа фото выбирают до
 * сохранения, ссылки на сервере пока нет — показываем сам файл через
 * object-URL, как это делает карточка сохранённого заказа.
 */
function PendingThumb({
  file,
  onRemove,
}: {
  file: File;
  onRemove: () => void;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  return (
    <div className="group/thumb relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-sand-200 bg-sand-100">
      {url ? (
        <img
          src={url}
          alt={file.name}
          title={`${file.name} · ${formatSize(file.size)}`}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center px-1 text-center text-[10px] text-ink-900/45">
          {file.name}
        </span>
      )}
      <button
        type="button"
        aria-label={`Убрать файл ${file.name}`}
        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-lg bg-ink-900/60 text-xs text-white opacity-100 transition-opacity sm:opacity-0 hover:bg-rose-600 group-focus-within/thumb:opacity-100 group-hover/thumb:opacity-100"
        onClick={onRemove}
      >
        ✕
      </button>
    </div>
  );
}

/** Форма сделки: позиции каталога + расчёт суммы той же формулой, что на сервере. */
export function DealForm({
  deal,
  onSaved,
  onCancel,
}: {
  deal?: Deal | null;
  onSaved: (d: Deal) => void;
  onCancel: () => void;
}) {
  const clients = useClients();
  const products = useProducts();
  const categories = useCategories();
  const pipelines = usePipelines();
  const sources = useSources();
  const users = useStaffDirectory();
  const workshops = usePartners("WORKSHOP");
  const save = useSaveDeal();
  const saveProduct = useSaveProduct();

  const { user } = useAuth();

  const [values, setValues] = useState({
    title: deal?.title ?? "",
    clientId: deal?.clientId ?? "",
    stageId: deal?.stageId ?? "",
    sourceId: deal?.sourceId ?? "",
    ownerId: deal?.ownerId ?? user?.id ?? "",
    amount: deal?.amount ? String(deal.amount) : "",
    discount: deal?.discount ? String(deal.discount) : "",
    expectedCloseDate: deal?.expectedCloseDate
      ? toDateInput(deal.expectedCloseDate)
      : "",
    notes: deal?.notes ?? "",
    // Поля заказа (изделие, доставка/выдача, оплата, готовность)
    itemName: deal?.itemName ?? "",
    itemCategory: deal?.itemCategory ?? "",
    workCategory: deal?.workCategory ?? "",
    itemColor: deal?.itemColor ?? "",
    itemBrand: deal?.itemBrand ?? "",
    deliveryType: deal?.deliveryType ?? "",
    deliveryAddress: deal?.deliveryAddress ?? "",
    deliveryCost: deal?.deliveryCost != null ? String(deal.deliveryCost) : "",
    // Дата и время доставки — раздельно и оба необязательны; полночь в базе
    // означает «время не указано»
    deliveryDate: deal?.deliveryAt ? toDateInput(deal.deliveryAt) : "",
    deliveryTime: deal?.deliveryAt
      ? toDateTimeInput(deal.deliveryAt)
          .slice(11, 16)
          .replace(/^00:00$/, "")
      : "",
    // Вывоз: курьер забирает изделие у клиента (дата и, по желанию, время)
    pickupDate: deal?.pickupAt ? toDateInput(deal.pickupAt) : "",
    pickupTime: deal?.pickupAt
      ? toDateTimeInput(deal.pickupAt)
          .slice(11, 16)
          .replace(/^00:00$/, "")
      : "",
    pickupCost: deal?.pickupCost != null ? String(deal.pickupCost) : "",
    paymentType: deal?.paymentType ?? "",
    // Сколько клиент уже отдал: поле пишет оплату по сделке, из неё же
    // берётся строка «Оплачено» в квитанции
    paid: deal ? String(paidTotal(deal.payments ?? []) || "") : "",
    readyAt: deal?.readyAt ? toDateInput(deal.readyAt) : "",
    issueType: deal?.issueType ?? "",
    // Подрядчик. Новый заказ по умолчанию делает свой цех «ТИО» —
    // менеджер меняет подрядчика только когда работа уходит на сторону
    contractorName: deal ? (deal.contractorName ?? "") : "ТИО",
    contractorOrderNo: deal?.contractorOrderNo ?? "",
    masterName: deal?.masterName ?? "",
    contractorSum:
      deal?.contractorSum != null ? String(deal.contractorSum) : "",
    workshopId: deal?.workshopId ?? "",
  });
  // Новый заказ — сразу «свой цех» (см. contractorName выше)
  const [ownWorkshop, setOwnWorkshop] = useState(deal?.ownWorkshop ?? true);
  const [askReview, setAskReview] = useState(deal?.askReview ?? false);
  // Новый заказ открывается с одной пустой позицией — её сразу заполняют
  const emptyRow = (): ItemRow => ({
    productId: "",
    quantity: "1",
    price: "",
    selfCleaned: false,
    repaired: false,
    painted: false,
    note: "",
    itemName: "",
    itemColor: "",
    itemBrand: "",
  });
  const [items, setItems] = useState<ItemRow[]>(() => {
    const rows = (deal?.items ?? []).map((i) => ({
      productId: i.productId,
      quantity: String(i.quantity),
      price: String(i.price),
      selfCleaned: i.selfCleaned ?? false,
      repaired: i.repaired ?? false,
      painted: i.painted ?? false,
      note: i.note ?? "",
      itemName: i.itemName ?? "",
      itemColor: i.itemColor ?? "",
      itemBrand: i.itemBrand ?? "",
    }));
    return rows.length > 0 ? rows : [emptyRow()];
  });
  /**
   * Группы позиций по изделию: подряд идущие строки с одной и той же вещью
   * рисуются одной карточкой — иначе одно изделие с чисткой, покраской и
   * ремонтом выглядит тремя разными вещами (доработка 6, п. 7).
   */
  const itemGroups: number[][] = [];
  for (const [idx, it] of items.entries()) {
    const key = `${it.itemName}|${it.itemColor}|${it.itemBrand}`;
    const last = itemGroups[itemGroups.length - 1];
    const headRow = last ? (items[last[0] as number] as ItemRow) : null;
    const lastKey = headRow
      ? `${headRow.itemName}|${headRow.itemColor}|${headRow.itemBrand}`
      : null;
    // Незаполненное изделие каждый раз отдельной карточкой: иначе две пустые
    // позиции слиплись бы в одну
    if (last && lastKey === key && key !== "||") last.push(idx);
    else itemGroups.push([idx]);
  }

  const initialDraft = useRef(
    JSON.stringify({ values, items, ownWorkshop, askReview }),
  );
  const unsaved =
    initialDraft.current !==
    JSON.stringify({ values, items, ownWorkshop, askReview });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | undefined>();
  const [newClientOpen, setNewClientOpen] = useState(false);
  // Скидка другу по промокоду: в новом заказе её проставит сервер — здесь
  // только предупреждаем менеджера, чтобы сумма в карточке не удивляла.
  const loyalty = useLoyalty(values.clientId || undefined);
  const inviteDiscountPct =
    !deal &&
    loyalty.data?.enrolled &&
    !loyalty.data.account?.inviteDiscountUsedAt
      ? (loyalty.data.account?.inviteDiscountPct ?? 0)
      : 0;
  const [tab, setTab] = useState<TabKey>("deal");
  // Фото при приёмке: у нового заказа файлы выбирают до сохранения,
  // а загружаются они сразу после создания сделки. У каждого фото — тип
  // («до»/«после») и, по желанию, изделие, к которому оно относится
  const [pendingPhotos, setPendingPhotos] = useState<
    { file: File; kind: PhotoKind; itemLabel: string }[]
  >([]);
  const photoInputRef = useRef<HTMLInputElement>(null);
  // Куда пойдут выбранные файлы — задаётся кнопкой строки: секция и изделие
  const photoTargetRef = useRef<{ kind: PhotoKind; itemLabel: string }>({
    kind: "BEFORE",
    itemLabel: "",
  });
  const uploadAttachment = useUploadDealAttachment();

  // Свой цех из справочника (партнёр с isOwn) — подставляем его в заказ,
  // как только справочник загрузился, вместо захардкоженного «ТИО»
  const ownPartner = (workshops.data ?? []).find((w) => w.active && w.isOwn);
  useEffect(() => {
    if (deal || !ownWorkshop || !ownPartner) return;
    setValues((prev) =>
      prev.workshopId === "" && (prev.contractorName || "ТИО") === "ТИО"
        ? {
            ...prev,
            workshopId: ownPartner.id,
            contractorName: ownPartner.name,
          }
        : prev,
    );
  }, [deal, ownWorkshop, ownPartner]);

  // Источник заказа подставляем из карточки выбранного клиента — заменить
  // можно вручную (по правкам заказчика: «источник авто с возможностью замены»)
  const clientList = clients.data?.data ?? [];
  // biome-ignore lint/correctness/useExhaustiveDependencies: следим только за сменой клиента
  useEffect(() => {
    if (deal || !values.clientId || values.sourceId) return;
    const picked = clientList.find((c) => c.id === values.clientId);
    if (picked?.sourceId)
      setValues((prev) => ({ ...prev, sourceId: picked.sourceId as string }));
  }, [values.clientId, clientList, deal]);

  const productById = useMemo(
    () => new Map((products.data ?? []).map((p) => [p.id, p])),
    [products.data],
  );

  // Изделия из состава заказа — варианты привязки фото
  const itemOptions = useMemo(() => {
    const out: string[] = [];
    for (const i of items) {
      const label = dealItemLabel(i);
      if (label && !out.includes(label)) out.push(label);
    }
    return out;
  }, [items]);

  // Категория изделия видна из самой вещи — не заставляем выбирать её руками.
  // Менеджер может поправить: свой выбор в values.itemCategory перекрывает
  // подсказку.
  const autoItemCategory = useMemo(
    () => itemCategoryFor(items.find((i) => i.itemName.trim())?.itemName),
    [items],
  );
  const itemCategory = values.itemCategory || autoItemCategory || "";

  // Категория работ — из категорий выбранных услуг каталога: чистка, ремонт
  // или и то и другое сразу («Комплекс»)
  const autoWorkCategory = useMemo(() => {
    const kinds = new Set<string>();
    for (const i of items) {
      const cat = productById.get(i.productId)?.category?.name ?? "";
      if (/покрас/i.test(cat)) kinds.add("Покраска");
      else if (/реставр/i.test(cat)) kinds.add("Реставрация");
      else if (/ремонт/i.test(cat)) kinds.add("Ремонт");
      else if (/чистк/i.test(cat)) kinds.add("Химчистка");
    }
    if (kinds.size === 0) return "";
    return kinds.size > 1 ? "Комплекс" : [...kinds][0];
  }, [items, productById]);
  const workCategory = values.workCategory || autoWorkCategory;

  // Уже внесённые оплаты: поле «Оплачено» показывает итог, а на сервер уходит
  // разница — повторное сохранение карточки не задваивает платёж
  const alreadyPaid = paidTotal(deal?.payments ?? []);

  // Самовывоз и офис бесплатны, всё остальное — платная доставка
  const isPaidDelivery =
    !!values.deliveryType &&
    !["Офис", "Самовывоз"].includes(values.deliveryType);
  // Курьер сначала вывозит изделие от клиента, потом привозит готовое обратно
  const isCourier = values.deliveryType === "Курьер";

  // Живой итог — той же формулой, что и на сервере (@crmbase/shared).
  // Работа курьера (вывоз и доставка) в итог не входит — оплачивается отдельно.
  const preview = useMemo(() => {
    const built = items
      .filter((i) => i.productId)
      .map((i) => {
        const base = productById.get(i.productId)?.price ?? 0;
        const price = i.price === "" ? base : Number(i.price) || 0;
        const qty = Number(i.quantity) || 0;
        return { lineTotal: lineTotal(price, qty) };
      });
    return dealAmount(
      built,
      Number(values.discount) || 0,
      Number(values.amount) || 0,
    );
  }, [items, values.discount, values.amount, productById]);

  // Сумма услуг до скидки — от неё считаем скидку в процентах
  const subtotal = useMemo(
    () =>
      items
        .filter((i) => i.productId)
        .reduce((acc, i) => {
          const base = productById.get(i.productId)?.price ?? 0;
          const price = i.price === "" ? base : Number(i.price) || 0;
          return acc + lineTotal(price, Number(i.quantity) || 0);
        }, 0),
    [items, productById],
  );

  const set = (k: keyof typeof values, v: string) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  // Новая услуга прямо из поиска в составе заказа: заводим в каталоге с ценой 0
  // и сразу выбираем в позиции — цену менеджер вписывает в поле «Цена» справа
  const createService = async (
    name: string,
    categoryId: string,
    patch: (data: Partial<ItemRow>) => void,
  ) => {
    try {
      const created = await saveProduct.mutateAsync({
        data: {
          name,
          type: "SERVICE",
          price: 0,
          unit: "услуга",
          active: true,
          categoryId,
        },
      });
      patch({ productId: created.id, price: "" });
      toast(`Услуга «${created.name}» добавлена в каталог`);
    } catch (err) {
      if (err instanceof ApiError) toast(err.message);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(undefined);
    const payload: DealInput | Record<string, unknown> = {
      ...values,
      // Подсказанные категории сохраняем наравне с выбранными вручную
      itemCategory,
      workCategory,
      // Оплата: сервер сам добавит платёж на разницу с уже внесённым
      paid: values.paid === "" ? undefined : Number(values.paid),
      askReview,
      ownWorkshop,
      // Дата без времени сохраняется полуночью — на печати и публичной
      // странице такое время не показывается
      deliveryAt: values.deliveryDate
        ? `${values.deliveryDate}T${values.deliveryTime || "00:00"}`
        : "",
      // Вывоз есть только у курьера — при смене типа дата не тянется за заказом
      pickupAt:
        isCourier && values.pickupDate
          ? `${values.pickupDate}T${values.pickupTime || "00:00"}`
          : "",
      pickupCost:
        isCourier && values.pickupCost !== ""
          ? Number(values.pickupCost)
          : undefined,
      amount: values.amount === "" ? 0 : Number(values.amount),
      discount: values.discount === "" ? 0 : Number(values.discount),
      // Бесплатная доставка не должна тянуть за собой цену из прошлого выбора
      deliveryCost:
        isPaidDelivery && values.deliveryCost !== ""
          ? Number(values.deliveryCost)
          : 0,
      items: items
        .filter((i) => i.productId)
        .map((i) => ({
          productId: i.productId,
          quantity: Number(i.quantity) || 1,
          ...(i.price === "" ? {} : { price: Number(i.price) }),
          selfCleaned: i.selfCleaned,
          repaired: i.repaired,
          painted: i.painted,
          note: i.note || "",
          itemName: i.itemName || "",
          itemColor: i.itemColor || "",
          itemBrand: i.itemBrand || "",
        })),
    };
    const parsed = dealInput.safeParse(payload);
    if (!parsed.success) {
      setErrors(zodErrorMap(parsed.error));
      return;
    }
    setErrors({});
    try {
      const saved = await save.mutateAsync({ id: deal?.id, data: parsed.data });
      // Фото, выбранные до сохранения, догружаем к созданной сделке
      if (!deal && pendingPhotos.length > 0) {
        try {
          for (const p of pendingPhotos) {
            await uploadAttachment.mutateAsync({
              dealId: saved.id,
              file: p.file,
              kind: p.kind,
              itemLabel: p.itemLabel || undefined,
            });
          }
          toast(`Сделка создана, фото загружено: ${pendingPhotos.length}`);
        } catch {
          toast(
            "Сделка создана, но фото загрузить не удалось — приложите их в карточке заказа",
          );
        }
      } else {
        toast(deal ? "Сделка обновлена" : "Сделка создана");
      }
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError) setApiError(err.message);
    }
  };

  // Этапы выбранной/всех воронок для селекта (только при создании)
  const stageOptions = (pipelines.data ?? []).flatMap((p) =>
    p.stages
      .filter((s) => s.kind === "OPEN")
      .map((s) => ({
        id: s.id,
        label:
          (pipelines.data ?? []).length > 1 ? `${p.name} · ${s.name}` : s.name,
      })),
  );

  // flex + order: состав заказа показываем выше доставки, не перенося разметку
  return (
    // noValidate: валидация — zod-схемой; браузерная блокировка из-за
    // недозаполненных date/time-полей («введите значение полностью») не нужна
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {/* Вкладки: заказ отдельно от работы цеха и фотографий изделия */}
      <div className="order-1 flex gap-1.5 border-b border-sand-200 pb-3">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={clsx(
              "rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors",
              tab === t.key
                ? "bg-brand-50 text-brand-600"
                : "text-ink-900/45 hover:bg-sand-100 hover:text-ink-900/70",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        className={
          tab === "deal" ? "order-2 grid gap-4 sm:grid-cols-2" : "hidden"
        }
      >
        <div>
          <span className="label">Клиент *</span>
          <ClientPicker
            clients={clients.data?.data ?? []}
            value={values.clientId}
            onChange={(id) => set("clientId", id)}
            onCreateNew={() => setNewClientOpen(true)}
          />
          <FieldError msg={errors.clientId} />
        </div>
        {!deal && (
          <div>
            <label className="label" htmlFor="df-stage">
              Этап
            </label>
            <select
              id="df-stage"
              className="input"
              value={values.stageId}
              onChange={(e) => set("stageId", e.target.value)}
            >
              <option value="">— первый этап воронки —</option>
              {stageOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="df-owner">
            Ответственный
          </label>
          <select
            id="df-owner"
            className="input"
            value={values.ownerId}
            onChange={(e) => set("ownerId", e.target.value)}
          >
            <option value="">— не назначен —</option>
            {(users.data ?? [])
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="df-source">
            Источник
          </label>
          <select
            id="df-source"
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
      </div>

      {/* Доставка, готовность и оплата — под составом заказа */}
      <div
        className={
          tab === "deal" ? "order-4 border-t border-sand-200 pt-3" : "hidden"
        }
      >
        <span className="label">Доставка и оплата</span>
        {/*
          Порядок полей — как в работе курьера: сначала вывоз (забрали у
          клиента), потом доставка (привезли готовое). У каждой даты рядом
          своя стоимость; ни одна из них в сумму заказа не входит.
        */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="df-delivery-type">
              Тип доставки
            </label>
            <select
              id="df-delivery-type"
              className="input"
              value={values.deliveryType}
              onChange={(e) => set("deliveryType", e.target.value)}
            >
              <option value="">— не выбран —</option>
              {DELIVERY_TYPES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Вывоз: курьер забирает изделие у клиента */}
          {isCourier && (
            <div>
              <label className="label" htmlFor="df-pickup-at">
                Дата и время вывоза
              </label>
              <div className="flex gap-2">
                <input
                  id="df-pickup-at"
                  type="date"
                  className="input"
                  value={values.pickupDate}
                  onChange={(e) => set("pickupDate", e.target.value)}
                />
                {/* Время — по желанию: без него вывоз «в течение дня» */}
                <input
                  aria-label="Время вывоза"
                  type="time"
                  className="input max-w-28"
                  value={values.pickupTime}
                  onChange={(e) => set("pickupTime", e.target.value)}
                  disabled={!values.pickupDate}
                />
              </div>
            </div>
          )}
          {isCourier && (
            <div>
              <label className="label" htmlFor="df-pickup-cost">
                Стоимость вывоза, ₽
              </label>
              <input
                id="df-pickup-cost"
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={values.pickupCost}
                onChange={(e) => set("pickupCost", e.target.value)}
              />
              <p className="mt-1 text-xs text-ink-900/40">
                не входит в сумму заказа
              </p>
            </div>
          )}

          {/* Доставка: курьер привозит готовое изделие клиенту */}
          <div>
            {isPaidDelivery && (
              <label className="label">
                Адрес доставки
                <input
                  className="input mt-1"
                  value={values.deliveryAddress}
                  onChange={(e) => set("deliveryAddress", e.target.value)}
                  placeholder="Улица, дом, квартира, подъезд"
                />
              </label>
            )}
            <label className="label" htmlFor="df-delivery-at">
              Дата и время доставки
            </label>
            <div className="flex gap-2">
              <input
                id="df-delivery-at"
                type="date"
                className="input"
                value={values.deliveryDate}
                onChange={(e) => set("deliveryDate", e.target.value)}
              />
              {/* Время — по желанию: без него доставка «в течение дня» */}
              <input
                aria-label="Время доставки"
                type="time"
                className="input max-w-28"
                value={values.deliveryTime}
                onChange={(e) => set("deliveryTime", e.target.value)}
                disabled={!values.deliveryDate}
              />
            </div>
          </div>
          {/* Курьер и доставка службами — платные */}
          {isPaidDelivery && (
            <div>
              <label className="label" htmlFor="df-delivery-cost">
                Стоимость доставки, ₽
              </label>
              <input
                id="df-delivery-cost"
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={values.deliveryCost}
                onChange={(e) => set("deliveryCost", e.target.value)}
              />
              <p className="mt-1 text-xs text-ink-900/40">
                не входит в сумму заказа
              </p>
            </div>
          )}

          <div>
            <label className="label" htmlFor="df-ready-at">
              Дата готовности
            </label>
            <input
              id="df-ready-at"
              type="date"
              className="input"
              value={values.readyAt}
              onChange={(e) => set("readyAt", e.target.value)}
            />
          </div>
          {/* Ниже — оплата. Сумма заказа считается по составу и показана
              в «Итоге», отдельным полем её вводят только без услуг. */}
          {!items.some((i) => i.productId) && (
            <div>
              <label className="label" htmlFor="df-amount-issue">
                Сумма, ₽
              </label>
              <input
                id="df-amount-issue"
                className="input"
                inputMode="decimal"
                placeholder="0"
                value={values.amount}
                onChange={(e) => set("amount", e.target.value)}
              />
              <p className="mt-1 text-xs text-ink-900/40">
                если услуги не выбраны
              </p>
            </div>
          )}
          <div>
            <label className="label" htmlFor="df-paid">
              Оплачено, ₽
            </label>
            <input
              id="df-paid"
              className="input"
              inputMode="decimal"
              placeholder="0"
              value={values.paid}
              onChange={(e) => set("paid", e.target.value)}
            />
            <p className="mt-1 text-xs text-ink-900/40">
              {alreadyPaid > 0
                ? `внесено ${money(alreadyPaid)} — можно дописать сверху`
                : "попадёт в квитанцию и в остаток к доплате"}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="df-pay-type">
              Тип оплаты
            </label>
            <select
              id="df-pay-type"
              className="input"
              value={values.paymentType}
              onChange={(e) => set("paymentType", e.target.value)}
            >
              <option value="">— не выбран —</option>
              {ORDER_PAYMENT_TYPES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="df-issue-type">
              Тип выдачи
            </label>
            <select
              id="df-issue-type"
              className="input"
              value={values.issueType}
              onChange={(e) => set("issueType", e.target.value)}
            >
              <option value="">— не выбран —</option>
              {DELIVERY_TYPES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={askReview}
            onChange={(e) => setAskReview(e.target.checked)}
          />
          Взять отзыв после выдачи
        </label>
      </div>

      {/* Цех: свой или подрядчик из справочника партнёров — вкладка «Цех» */}
      <div className={tab === "workshop" ? "order-3 pt-1" : "hidden"}>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-3">
          <span className="label mb-0">Цех</span>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!!deal?.workshopAllocations?.length}
              checked={ownWorkshop}
              onChange={(e) => {
                const own = e.target.checked;
                setOwnWorkshop(own);
                // Свой цех — это «ТИО» (или свой цех из справочника);
                // при снятии галки выбор подрядчика начинается заново
                setValues((prev) => ({
                  ...prev,
                  workshopId: own && ownPartner ? ownPartner.id : "",
                  contractorName: own ? (ownPartner?.name ?? "ТИО") : "",
                }));
              }}
            />
            Свой цех
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <label className="label" htmlFor="df-workshop">
              {ownWorkshop ? "Свой цех" : "Подрядчик"}
            </label>
            <select
              id="df-workshop"
              className="input"
              disabled={!!deal?.workshopAllocations?.length}
              value={values.workshopId}
              onChange={(e) => {
                const id = e.target.value;
                set("workshopId", id);
                // Название дублируем в текстовое поле — оно уходит в печать
                const picked = (workshops.data ?? []).find((w) => w.id === id);
                if (picked) set("contractorName", picked.name);
              }}
            >
              <option value="">— из справочника —</option>
              {(workshops.data ?? [])
                .filter((w) => w.active && w.isOwn === ownWorkshop)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
            <input
              className="input mt-2"
              placeholder="или впишите вручную"
              value={values.contractorName}
              onChange={(e) => set("contractorName", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="df-contractor-no">
              № заказа подрядчика
            </label>
            <input
              id="df-contractor-no"
              className="input"
              value={values.contractorOrderNo}
              onChange={(e) => set("contractorOrderNo", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="df-master">
              Мастер
            </label>
            <datalist id="df-staff">
              {(users.data ?? [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.name} />
                ))}
            </datalist>
            <input
              id="df-master"
              list="df-staff"
              className="input"
              value={values.masterName}
              onChange={(e) => set("masterName", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="df-contractor-sum">
              Сумма подрядчика, ₽
            </label>
            <input
              id="df-contractor-sum"
              className="input"
              inputMode="decimal"
              disabled={!!deal?.workshopAllocations?.length}
              value={values.contractorSum}
              onChange={(e) => set("contractorSum", e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Состав заказа: изделие и сколько угодно услуг к нему, цена по каждой */}
      <div className={tab === "deal" ? "order-3" : "hidden"}>
        <span className="label">Состав заказа</span>
        {items.length === 0 && (
          <p className="rounded-xl bg-sand-100 px-4 py-3 text-sm text-ink-900/50">
            Добавьте изделие и услугу — или укажите сумму заказа вручную ниже.
          </p>
        )}
        {/* Изделия заказа: у каждой вещи своя карточка, внутри — сколько
            угодно услуг со своей ценой (доработка 6, п. 7) */}
        <div className="space-y-3">
          {itemGroups.map((group) => {
            const head = items[group[0] as number] as ItemRow;
            // Правка изделия применяется ко всем его услугам разом
            const patchItem = (data: Partial<ItemRow>) =>
              setItems((prev) =>
                prev.map((it, i) =>
                  group.includes(i) ? { ...it, ...data } : it,
                ),
              );
            const groupTotal = group.reduce((acc, i) => {
              const row = items[i] as ItemRow;
              const base = productById.get(row.productId)?.price ?? 0;
              const p = row.price === "" ? base : Number(row.price) || 0;
              return acc + lineTotal(p, Number(row.quantity) || 0);
            }, 0);

            return (
              <div
                key={group[0]}
                className="rounded-xl border border-sand-200 bg-sand-50/50 p-3"
              >
                {/* Изделие: что принесли */}
                <div className="grid gap-2 sm:grid-cols-[1fr_210px_170px_32px]">
                  <SuggestInput
                    field="item"
                    ariaLabel="Изделие"
                    placeholder="Изделие: кроссовки, сумка…"
                    staticOptions={ITEM_SUGGESTIONS}
                    value={head.itemName}
                    onChange={(v) => patchItem({ itemName: v })}
                  />
                  {/* Цветов у вещи бывает несколько — выбираем чипами */}
                  <ColorMultiInput
                    value={head.itemColor}
                    onChange={(v) => patchItem({ itemColor: v })}
                  />
                  <SuggestInput
                    field="brand"
                    ariaLabel="Бренд изделия"
                    placeholder="Бренд: найк → Nike"
                    value={head.itemBrand}
                    onChange={(v) => patchItem({ itemBrand: v })}
                  />
                  <button
                    type="button"
                    aria-label="Убрать изделие"
                    className="grid h-9 w-8 place-items-center self-start rounded-lg text-ink-900/40 transition-colors hover:bg-rose-50 hover:text-rose-600"
                    onClick={() =>
                      setItems((prev) => {
                        const left = prev.filter((_, i) => !group.includes(i));
                        return left.length > 0 ? left : [emptyRow()];
                      })
                    }
                  >
                    ✕
                  </button>
                </div>

                <div className="my-2 flex flex-wrap gap-4 text-xs">
                  {(
                    [
                      ["selfCleaned", "Самостоятельная чистка"],
                      ["repaired", "Ремонтировали"],
                      ["painted", "Красили"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={head[key]}
                        onChange={(e) => patchItem({ [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {/* Услуги этого изделия: чистка, покраска, ремонт — у каждой
                    своя цена */}
                {group.map((idx) => {
                  const item = items[idx] as ItemRow;
                  const product = productById.get(item.productId);
                  const basePrice = product?.price ?? 0;
                  const price =
                    item.price === "" ? basePrice : Number(item.price) || 0;
                  const total = lineTotal(price, Number(item.quantity) || 0);
                  const patch = (data: Partial<ItemRow>) =>
                    setItems((prev) =>
                      prev.map((it, i) =>
                        i === idx ? { ...it, ...data } : it,
                      ),
                    );
                  return (
                    <div
                      key={idx}
                      className="mt-2 grid gap-2 sm:grid-cols-[1fr_90px_110px_100px_32px]"
                    >
                      <ProductPicker
                        products={products.data ?? []}
                        categories={categories.data ?? []}
                        value={item.productId}
                        onChange={(id) => {
                          // Цена из каталога подставляется сразу — её можно
                          // поправить под конкретный заказ
                          const picked = productById.get(id);
                          patch({
                            productId: id,
                            price: picked ? String(picked.price) : "",
                          });
                        }}
                        onCreate={(name, categoryId) =>
                          createService(name, categoryId, patch)
                        }
                      />
                      <input
                        aria-label="Количество"
                        className="input"
                        inputMode="decimal"
                        placeholder="кол-во"
                        value={item.quantity}
                        onChange={(e) => patch({ quantity: e.target.value })}
                      />
                      <input
                        aria-label="Цена"
                        className="input"
                        inputMode="decimal"
                        placeholder={product ? String(basePrice) : "цена"}
                        value={item.price}
                        onChange={(e) => patch({ price: e.target.value })}
                      />
                      <span className="self-center text-right text-sm font-semibold">
                        {money(round2(total))}
                      </span>
                      {/* Убрать одну услугу, оставив изделие */}
                      <button
                        type="button"
                        title="Убрать услугу"
                        aria-label="Убрать услугу"
                        className="grid h-9 w-8 place-items-center rounded-lg text-ink-900/35 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                        disabled={group.length === 1}
                        onClick={() =>
                          setItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        −
                      </button>
                    </div>
                  );
                })}

                <div className="mt-2 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    className="text-sm font-semibold text-brand-600 transition-colors hover:text-brand-700"
                    onClick={() =>
                      setItems((prev) => {
                        const last = group[group.length - 1] as number;
                        return [
                          ...prev.slice(0, last + 1),
                          {
                            ...emptyRow(),
                            itemName: head.itemName,
                            selfCleaned: head.selfCleaned,
                            repaired: head.repaired,
                            painted: head.painted,
                            itemColor: head.itemColor,
                            itemBrand: head.itemBrand,
                          },
                          ...prev.slice(last + 1),
                        ];
                      })
                    }
                  >
                    + Услуга этому изделию
                  </button>
                  {group.length > 1 && (
                    <span className="text-sm text-ink-900/50">
                      Итого по изделию:{" "}
                      <span className="font-semibold text-ink-900">
                        {money(round2(groupTotal))}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className="btn-outline mt-3 w-full py-2 text-sm font-semibold text-brand-600"
          onClick={() => setItems((prev) => [...prev, emptyRow()])}
        >
          + Добавить изделие
        </button>

        {/* Категории заказа: подставляются сами, но их можно поправить */}
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="df-item-category">
              Категория изделия
            </label>
            <select
              id="df-item-category"
              className="input"
              value={itemCategory}
              onChange={(e) => set("itemCategory", e.target.value)}
            >
              <option value="">— не указана —</option>
              {ITEM_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-900/40">
              {autoItemCategory && !values.itemCategory
                ? "определена по изделию"
                : "по названию изделия"}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="df-work-category">
              Категория работ
            </label>
            <select
              id="df-work-category"
              className="input"
              value={workCategory}
              onChange={(e) => set("workCategory", e.target.value)}
            >
              <option value="">— не указана —</option>
              {WORK_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-900/40">
              {autoWorkCategory && !values.workCategory
                ? "определена по услугам заказа"
                : "по выбранным услугам"}
            </p>
          </div>
        </div>

        {/* Одно примечание на весь заказ */}
        <div className="mt-3">
          <label className="label" htmlFor="df-notes">
            Примечание
          </label>
          <input
            id="df-notes"
            className="input"
            placeholder="Пятно на носке, просили не красить подошву…"
            value={values.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </div>
      </div>

      <div
        className={
          tab === "deal" ? "order-5 grid gap-4 sm:grid-cols-3" : "hidden"
        }
      >
        <div>
          <label className="label" htmlFor="df-discount">
            Скидка
          </label>
          {/* Готовые размеры скидки, но своё значение вписать тоже можно */}
          <div className="flex gap-2">
            <select
              className="input max-w-28"
              aria-label="Размер скидки в процентах"
              value=""
              onChange={(e) => {
                const pct = Number(e.target.value);
                if (!pct) return set("discount", "0");
                const base = subtotal || Number(values.amount) || 0;
                set("discount", String(Math.round((base * pct) / 100)));
              }}
            >
              <option value="">%</option>
              {DISCOUNT_PRESETS.filter(Boolean).map((p) => (
                <option key={p} value={p}>
                  {p}%
                </option>
              ))}
            </select>
            <input
              id="df-discount"
              className="input"
              inputMode="decimal"
              placeholder="0 ₽"
              value={values.discount}
              onChange={(e) => set("discount", e.target.value)}
            />
          </div>
          <FieldError msg={errors.amount} />
          <p className="mt-2 text-sm">
            Баланс бонусов: {loyalty.data?.account?.balance ?? 0}
          </p>
          {deal && !unsaved && values.clientId === deal.clientId ? (
            <RedeemBonuses deal={deal} />
          ) : (
            <p className="mt-1 text-xs text-ink-900/60">
              Сохраните новый заказ и изменения скидки. Затем здесь можно
              списать бонусы.
            </p>
          )}

          {inviteDiscountPct > 0 && !Number(values.discount) && (
            <p className="mt-1 text-xs font-medium text-brand-700">
              Клиент пришёл по промокоду — скидку {inviteDiscountPct}% применим
              при сохранении
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor="df-close">
            Ожидаемое закрытие
          </label>
          <input
            id="df-close"
            type="date"
            className="input"
            value={values.expectedCloseDate}
            onChange={(e) => set("expectedCloseDate", e.target.value)}
          />
        </div>
        <div className="self-end rounded-xl bg-brand-50 px-4 py-2.5 text-right">
          <span className="block text-xs text-brand-700/70">Итог</span>
          <span className="font-display text-lg font-semibold text-brand-700">
            {money(preview)}
          </span>
        </div>
      </div>

      {/* Фото изделия «до/после» — отдельная вкладка */}
      <div className={tab === "photos" ? "order-3 pt-1" : "hidden"}>
        {deal ? (
          <DealFiles
            dealId={deal.id}
            attachments={deal.attachments ?? []}
            title="Фото изделия"
            itemLabels={dealItemLabels(deal.items)}
          />
        ) : (
          <div className="space-y-4">
            <span className="label mb-0">Фото изделия</span>
            <input
              ref={photoInputRef}
              type="file"
              multiple
              accept="image/*,video/*,application/pdf"
              className="hidden"
              aria-label="Фото изделия"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                const { kind, itemLabel } = photoTargetRef.current;
                if (files.length > 0)
                  setPendingPhotos((prev) => [
                    ...prev,
                    ...files.map((file) => ({ file, kind, itemLabel })),
                  ]);
                if (photoInputRef.current) photoInputRef.current.value = "";
              }}
            />
            {(["BEFORE", "AFTER"] as PhotoKind[]).map((kind) => {
              const list = pendingPhotos
                .map((p, idx) => ({ ...p, idx }))
                .filter((p) => p.kind === kind);
              // Строки — по количеству изделий заказа; фото без привязки
              // (и заказ без изделий) собираются в отдельной строке
              const extra = list
                .map((p) => p.itemLabel)
                .filter((l) => l && !itemOptions.includes(l));
              const rows = [...itemOptions, ...new Set(extra)];
              if (rows.length === 0 || list.some((p) => !p.itemLabel))
                rows.push("");
              return (
                <div key={kind}>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-sm font-semibold text-ink-900/70">
                      {kind === "BEFORE" ? "Фото «до»" : "Фото «после»"}
                    </span>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        className="btn-ghost py-1 text-sm"
                        onClick={() => {
                          photoTargetRef.current = { kind, itemLabel: "" };
                          photoInputRef.current?.click();
                        }}
                      >
                        + Фото
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {rows.map((item) => {
                      const arr = list.filter(
                        (p) => (p.itemLabel || "") === item,
                      );
                      return (
                        <div
                          key={item || "__none__"}
                          className="rounded-xl border border-sand-200 bg-sand-50/40 px-3 py-2"
                        >
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate text-xs text-ink-900/55">
                              {item || "Без привязки к изделию"}
                            </span>
                            <button
                              type="button"
                              className="shrink-0 text-xs font-semibold text-brand-600 transition-colors hover:text-brand-700"
                              onClick={() => {
                                photoTargetRef.current = {
                                  kind,
                                  itemLabel: item,
                                };
                                photoInputRef.current?.click();
                              }}
                            >
                              + Фото
                            </button>
                          </div>
                          {arr.length === 0 ? (
                            <p className="text-xs text-ink-900/35">
                              {kind === "BEFORE"
                                ? "Фото при приёмке не добавлены — загрузятся после сохранения заказа"
                                : "Фото результата не добавлены"}
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              {arr.map((p) => (
                                <PendingThumb
                                  key={`${p.file.name}-${p.idx}`}
                                  file={p.file}
                                  onRemove={() =>
                                    setPendingPhotos((prev) =>
                                      prev.filter((_, i) => i !== p.idx),
                                    )
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="order-7">
        <FormErrors
          errors={errors}
          labelFor={(k) => LABELS[k]}
          apiError={apiError}
        />
      </div>

      <div className="order-8 flex justify-end gap-2 pt-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Отмена
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={save.isPending || uploadAttachment.isPending}
        >
          {uploadAttachment.isPending
            ? "Загружаем фото…"
            : save.isPending
              ? "Сохраняем…"
              : "Сохранить"}
        </button>
      </div>

      <Modal
        open={newClientOpen}
        onClose={() => setNewClientOpen(false)}
        title="Новый клиент"
      >
        <ClientForm
          onSaved={(c) => {
            setNewClientOpen(false);
            set("clientId", c.id);
          }}
          onCancel={() => setNewClientOpen(false)}
        />
      </Modal>
    </form>
  );
}
