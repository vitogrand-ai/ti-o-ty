/**
 * Настройки: воронки и этапы (конструктор), источники, категории каталога,
 * данные компании. Разделы доступны ADMIN/DIRECTOR (запись этапов/настроек
 * дополнительно ограничена на API).
 */
import {
  CHANNEL_LABELS,
  LOYALTY_DEFAULTS,
  companySettings,
  loyaltySettings,
  type CompanySettings,
  type LoyaltySettings,
} from "@crmbase/shared";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../components/Modal";
import {
  BranchesEditor,
  ExchangeBlock,
  FiscalEditor,
  ModulesEditor,
  NotifyEditor,
} from "../components/Settings7";
import { Loading, PageHeader, SourceTag } from "../components/ui";
import {
  useCategories,
  useChannelsStatus,
  useDeleteCategory,
  useDeleteSource,
  useLoyaltySettings,
  usePipelineMutations,
  usePipelines,
  useSaveCategory,
  useSaveLoyaltySettings,
  useSaveSetting,
  useSaveSource,
  useSettings,
  useSources,
} from "../lib/queries";
import { toast } from "../lib/toast";
import { CustomerCareEditor } from "../components/CustomerCare";
import { AiAssistEditor } from "../components/AiAssistSettings";
import type { Pipeline, Stage } from "../lib/types";

export function SettingsPage() {
  return (
    <div>
      <PageHeader
        title="Настройки"
        subtitle="Воронки, программа лояльности, источники, категории и данные компании"
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <PipelinesEditor />
          <LoyaltyEditor />
          <CustomerCareEditor />
          {/* Доработка 7: блоки появляются по мере включения модулей */}
          <NotifyEditor />
          <BranchesEditor />
        </div>
        <div className="space-y-6">
          <SourcesEditor />
          <CategoriesEditor />
          <CompanyEditor />
          <ChannelsStatus />
          <AiAssistEditor />
          {/* Выключатель всей доработки 7 — сразу под каналами,
              чтобы владелец нашёл его, не листая страницу */}
          <ModulesEditor />
          <FiscalEditor />
          <ExchangeBlock />
        </div>
      </div>
    </div>
  );
}

// ─────────────── Воронки и этапы ───────────────

function PipelinesEditor() {
  const pipelines = usePipelines();
  const m = usePipelineMutations();
  const [newName, setNewName] = useState("");
  const [toDelete, setToDelete] = useState<Pipeline | null>(null);

  if (pipelines.isLoading) return <Loading />;

  return (
    <div className="card p-5">
      <h2 className="mb-4 text-lg font-semibold">Воронки и этапы</h2>

      <div className="space-y-5">
        {(pipelines.data ?? []).map((p) => (
          <PipelineBlock
            key={p.id}
            pipeline={p}
            onDelete={() => setToDelete(p)}
          />
        ))}
      </div>

      <form
        className="mt-5 flex gap-2 border-t border-sand-200 pt-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (newName.trim().length < 2) return;
          await m.create.mutateAsync({ name: newName.trim() });
          setNewName("");
          toast("Воронка создана");
        }}
      >
        <input
          aria-label="Название воронки"
          className="input flex-1"
          placeholder="Новая воронка (например, «Оптовые продажи»)"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button
          type="submit"
          className="btn-outline"
          disabled={m.create.isPending}
        >
          + Воронка
        </button>
      </form>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить воронку?"
        message={`Воронка «${toDelete?.name}» будет удалена. Удаление возможно, только если в ней нет сделок.`}
        onCancel={() => setToDelete(null)}
        loading={m.remove.isPending}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await m.remove.mutateAsync(toDelete.id);
            toast("Воронка удалена");
          } finally {
            setToDelete(null);
          }
        }}
      />
    </div>
  );
}

function PipelineBlock({
  pipeline,
  onDelete,
}: {
  pipeline: Pipeline;
  onDelete: () => void;
}) {
  const m = usePipelineMutations();
  const [stageName, setStageName] = useState("");
  const openStages = pipeline.stages.filter((s) => s.kind === "OPEN");

  const moveStage = (stage: Stage, dir: -1 | 1) => {
    const ids = openStages.map((s) => s.id);
    const idx = ids.indexOf(stage.id);
    const target = idx + dir;
    if (target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    m.reorderStages.mutate({ pipelineId: pipeline.id, ids });
  };

  return (
    <div className="rounded-xl border border-sand-200 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="font-semibold">
          {pipeline.name}
          {pipeline.isDefault && (
            <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-600">
              по умолчанию
            </span>
          )}
          <span className="ml-2 text-xs text-ink-900/40">
            {pipeline._count?.deals ?? 0} сделок
          </span>
        </p>
        <div className="flex gap-1">
          {!pipeline.isDefault && (
            <button
              type="button"
              className="btn-ghost px-2 py-1 text-xs"
              onClick={() => m.setDefault.mutate(pipeline.id)}
            >
              Сделать основной
            </button>
          )}
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              const name = prompt("Название воронки:", pipeline.name);
              if (name && name.trim().length >= 2)
                m.rename.mutate({
                  id: pipeline.id,
                  data: { name: name.trim() },
                });
            }}
          >
            Переименовать
          </button>
          <button
            type="button"
            className="btn-ghost px-2 py-1 text-xs text-rose-600"
            onClick={onDelete}
          >
            Удалить
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        {pipeline.stages.map((s) => (
          <div
            key={s.id}
            className="flex items-center gap-2 rounded-lg bg-sand-50 px-3 py-1.5 text-sm"
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: s.color || "#3d47f0" }}
            />
            <span className="min-w-0 flex-1 truncate">
              {s.name}
              {s.kind !== "OPEN" && (
                <span className="ml-1.5 text-[11px] text-ink-900/40">
                  ({s.kind === "WON" ? "успех" : "отказ"})
                </span>
              )}
              {s.revenueStart && (
                <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                  выручка отсюда
                </span>
              )}
              {s.isWorkshop && (
                <span className="ml-1.5 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-600">
                  цех
                </span>
              )}
              {s.isJunk && (
                <span className="ml-1.5 rounded bg-sand-200 px-1.5 py-0.5 text-[11px] font-medium text-ink-900/55">
                  не заявка
                </span>
              )}
            </span>
            <input
              aria-label="Цвет этапа"
              type="color"
              className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
              value={s.color || "#3d47f0"}
              onChange={(e) =>
                m.updateStage.mutate({
                  stageId: s.id,
                  data: { name: s.name, color: e.target.value },
                })
              }
            />
            <button
              type="button"
              className="btn-ghost px-1.5 py-0.5 text-xs"
              onClick={() => {
                const name = prompt("Название этапа:", s.name);
                if (name?.trim())
                  m.updateStage.mutate({
                    stageId: s.id,
                    data: { name: name.trim(), color: s.color ?? "" },
                  });
              }}
            >
              ✎
            </button>
            {s.kind === "OPEN" && (
              <>
                {/* С какого этапа считаем выручку и где лежит «Цех»
                    (доработка 6, пп. 3 и 14) */}
                <button
                  type="button"
                  title="Считать выручку с этого этапа"
                  aria-label={`Считать выручку с этапа ${s.name}`}
                  className="btn-ghost px-1.5 py-0.5 text-xs"
                  onClick={() =>
                    m.updateStage.mutate({
                      stageId: s.id,
                      data: {
                        name: s.name,
                        color: s.color ?? "",
                        revenueStart: !s.revenueStart,
                      },
                    })
                  }
                >
                  ₽
                </button>
                <button
                  type="button"
                  title="Этап «Цех»: включает светофор по изделиям"
                  aria-label={`Этап цеха: ${s.name}`}
                  className="btn-ghost px-1.5 py-0.5 text-xs"
                  onClick={() =>
                    m.updateStage.mutate({
                      stageId: s.id,
                      data: {
                        name: s.name,
                        color: s.color ?? "",
                        isWorkshop: !s.isWorkshop,
                      },
                    })
                  }
                >
                  🛠
                </button>
                {/* Нецелевой этап («Неквал»): его сделки не идут в «Сумму
                    заявок» на дашборде */}
                <button
                  type="button"
                  title="Нецелевой этап: не считать сделки заявками"
                  aria-label={`Нецелевой этап: ${s.name}`}
                  className="btn-ghost px-1.5 py-0.5 text-xs"
                  onClick={() =>
                    m.updateStage.mutate({
                      stageId: s.id,
                      data: {
                        name: s.name,
                        color: s.color ?? "",
                        isJunk: !s.isJunk,
                      },
                    })
                  }
                >
                  🚫
                </button>
                <button
                  type="button"
                  aria-label="Выше"
                  className="btn-ghost px-1.5 py-0.5 text-xs"
                  onClick={() => moveStage(s, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Ниже"
                  className="btn-ghost px-1.5 py-0.5 text-xs"
                  onClick={() => moveStage(s, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label="Удалить этап"
                  className="btn-ghost px-1.5 py-0.5 text-xs text-rose-600"
                  onClick={() => m.removeStage.mutate(s.id)}
                >
                  ✕
                </button>
              </>
            )}
          </div>
        ))}
      </div>

      <form
        className="mt-2 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!stageName.trim()) return;
          await m.addStage.mutateAsync({
            pipelineId: pipeline.id,
            data: { name: stageName.trim(), color: "" },
          });
          setStageName("");
        }}
      >
        <input
          aria-label="Новый этап"
          className="input flex-1 py-1.5 text-sm"
          placeholder="Новый рабочий этап…"
          value={stageName}
          onChange={(e) => setStageName(e.target.value)}
        />
        <button
          type="submit"
          className="btn-outline px-3 py-1.5 text-xs"
          disabled={m.addStage.isPending}
        >
          + Этап
        </button>
      </form>
    </div>
  );
}

// ─────────────── Источники ───────────────

function SourcesEditor() {
  const sources = useSources();
  const save = useSaveSource();
  const remove = useDeleteSource();
  const [name, setName] = useState("");
  const [color, setColor] = useState("#3d47f0");

  return (
    <div className="card p-5">
      <h2 className="mb-4 text-lg font-semibold">Источники привлечения</h2>
      <div className="flex flex-wrap gap-2">
        {(sources.data ?? []).map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1">
            <SourceTag name={s.name} color={s.color} />
            <button
              type="button"
              aria-label={`Удалить ${s.name}`}
              className="text-xs text-ink-900/30 hover:text-rose-600"
              onClick={() => remove.mutate(s.id)}
            >
              ✕
            </button>
          </span>
        ))}
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim().length < 2) return;
          await save.mutateAsync({ data: { name: name.trim(), color } });
          setName("");
        }}
      >
        <input
          aria-label="Название источника"
          className="input flex-1"
          placeholder="Например: Instagram"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Цвет"
          type="color"
          className="h-10 w-12 cursor-pointer rounded-xl border border-sand-300 bg-white p-1"
          value={color}
          onChange={(e) => setColor(e.target.value)}
        />
        <button type="submit" className="btn-outline" disabled={save.isPending}>
          + Источник
        </button>
      </form>
    </div>
  );
}

// ─────────────── Категории каталога ───────────────

function CategoriesEditor() {
  const categories = useCategories();
  const save = useSaveCategory();
  const remove = useDeleteCategory();
  const [name, setName] = useState("");

  const slugify = (s: string) =>
    s
      .toLowerCase()
      .replace(/[а-яё]/g, (ch) => {
        const map: Record<string, string> = {
          а: "a",
          б: "b",
          в: "v",
          г: "g",
          д: "d",
          е: "e",
          ё: "e",
          ж: "zh",
          з: "z",
          и: "i",
          й: "i",
          к: "k",
          л: "l",
          м: "m",
          н: "n",
          о: "o",
          п: "p",
          р: "r",
          с: "s",
          т: "t",
          у: "u",
          ф: "f",
          х: "h",
          ц: "c",
          ч: "ch",
          ш: "sh",
          щ: "sch",
          ъ: "",
          ы: "y",
          ь: "",
          э: "e",
          ю: "yu",
          я: "ya",
        };
        return map[ch] ?? "";
      })
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "category";

  return (
    <div className="card p-5">
      <h2 className="mb-4 text-lg font-semibold">Категории каталога</h2>
      <div className="space-y-1.5">
        {(categories.data ?? []).map((c) => (
          <div
            key={c.id}
            className="flex items-center justify-between rounded-lg bg-sand-50 px-3 py-1.5 text-sm"
          >
            <span>
              {c.name}
              <span className="ml-1.5 text-xs text-ink-900/40">
                {c._count?.products ?? 0} позиций
              </span>
            </span>
            <button
              type="button"
              aria-label={`Удалить ${c.name}`}
              className="text-xs text-ink-900/30 hover:text-rose-600"
              onClick={() => remove.mutate(c.id)}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim().length < 2) return;
          await save.mutateAsync({
            data: { name: name.trim(), slug: slugify(name) },
          });
          setName("");
        }}
      >
        <input
          aria-label="Название категории"
          className="input flex-1"
          placeholder="Например: Услуги"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn-outline" disabled={save.isPending}>
          + Категория
        </button>
      </form>
    </div>
  );
}

// ─────────────── Каналы «Диалогов» ───────────────

/** Как канал принимает входящие — понятным языком. */
const INTAKE_LABELS: Record<string, string> = {
  poll: "проверяем сами",
  webhook: "приходят вебхуком",
  none: "приёма нет",
};

function ChannelsStatus() {
  const channels = useChannelsStatus();
  const rows = (channels.data ?? []).filter((c) => c.channel !== "OTHER");

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">Каналы «Диалогов»</h2>
        <p className="text-xs text-ink-900/35">
          ключи хранятся в окружении сервера, не в базе
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map((ch) => (
          <div
            key={ch.channel}
            className="flex items-center justify-between gap-3 rounded-xl border border-sand-200 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="font-medium">
                {CHANNEL_LABELS[ch.channel as keyof typeof CHANNEL_LABELS] ??
                  ch.channel}
              </p>
              <p className="text-xs text-ink-900/40">
                {INTAKE_LABELS[ch.intake]}
                {ch.canSend ? " · отправка поддерживается" : " · только приём"}
              </p>
              {ch.health && <p className="mt-1 text-xs text-ink-900/80">{ch.health.issue}. {ch.health.action}</p>}
              {ch.health?.checkedAt && <p className="mt-1 text-xs text-ink-900/60">Проверено: {new Date(ch.health.checkedAt).toLocaleString("ru-RU")}</p>}
            </div>
            <span
              className={
                ch.health && ch.health.status !== "ok"
                  ? "shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
                  : ch.configured
                  ? "shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                  : "shrink-0 rounded-full bg-sand-100 px-2.5 py-1 text-xs text-ink-900/45"
              }
            >
              {ch.health ? ({ ok: "связь проверена", warning: "внимание", error: "сбой", unknown: "проверяем" }[ch.health.status]) : ch.configured ? "ключи заданы" : "нет ключей"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────── Данные компании ───────────────

// ─────────────── Программа лояльности «Клуб Ти-О-Ту» ───────────────

/** Числовое поле параметра программы с подписью и единицей измерения. */
function NumField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="label mb-1 block">{label}</span>
      <input
        className="input"
        inputMode="numeric"
        value={String(value)}
        onChange={(e) =>
          onChange(Number(e.target.value.replace(/\D/g, "")) || 0)
        }
      />
      {hint && (
        <span className="mt-1 block text-xs text-ink-900/40">{hint}</span>
      )}
    </label>
  );
}

function LoyaltyEditor() {
  const cleaningCategories = useCategories();
  const cfg = useLoyaltySettings();
  const save = useSaveLoyaltySettings();
  const [values, setValues] = useState<LoyaltySettings>(LOYALTY_DEFAULTS);

  useEffect(() => {
    const parsed = loyaltySettings.safeParse(cfg.data);
    if (parsed.success) setValues(parsed.data);
  }, [cfg.data]);

  const set = <K extends keyof LoyaltySettings>(k: K, v: LoyaltySettings[K]) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  if (cfg.isLoading) return <Loading />;

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Программа лояльности</h2>
          <p className="text-sm text-ink-900/45">
            «Клуб Ти-О-Ту»: единый кэшбэк, подарки и рефералы
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={values.enabled}
            onChange={(e) => set("enabled", e.target.checked)}
          />
          Включена
        </label>
      </div>

      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const parsed = loyaltySettings.safeParse(values);
          if (!parsed.success) {
            toast("Проверьте значения параметров", "error");
            return;
          }
          await save.mutateAsync(parsed.data);
          toast("Параметры программы сохранены");
        }}
      >
        {/* Ставка кэшбэка одна для всех (доработка 6, п. 6) */}
        <div>
          <span className="label">Кэшбэк</span>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumField
              label="Начисляем с каждой покупки, %"
              hint="база — оплата деньгами, бонусные оплаты кэшбэк не приносят"
              value={values.cashbackPct}
              onChange={(v) => set("cashbackPct", Math.min(100, v))}
            />
          </div>
        </div>

        {/* Списание и срок жизни бонусов */}
        <div className="grid gap-3 sm:grid-cols-2">
          <NumField
            label="Можно оплатить бонусами, % химчистки"
            value={values.redeemCapPct}
            onChange={(v) => set("redeemCapPct", Math.min(50, v))}
          />
          <NumField
            label="Срок жизни бонусов, дней"
            hint="сгорают партиями от даты начисления"
            value={values.ttlDays}
            onChange={(v) => set("ttlDays", Math.max(1, v))}
          />
        </div>

        <div>
          <span className="label">
            Категории химчистки для списания бонусов
          </span>
          <p className="mb-2 text-xs text-ink-900/50">
            Если ничего не выбрано, используется категория «Химчистка». Ремонт и
            товары бонусами не оплачиваются.
          </p>
          <div className="flex flex-wrap gap-3">
            {cleaningCategories.data?.map((category) => (
              <label key={category.id} className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={values.cleaningCategoryIds.includes(category.id)}
                  onChange={(e) =>
                    set(
                      "cleaningCategoryIds",
                      e.target.checked
                        ? [...values.cleaningCategoryIds, category.id]
                        : values.cleaningCategoryIds.filter(
                            (id) => id !== category.id,
                          ),
                    )
                  }
                />
                {category.name}
              </label>
            ))}
          </div>
          <label className="mt-3 block text-sm">
            Общая скидка в смешанном заказе
            <select
              className="input mt-1"
              value={values.cleaningDiscountRule}
              onChange={(e) =>
                set(
                  "cleaningDiscountRule",
                  e.target.value as LoyaltySettings["cleaningDiscountRule"],
                )
              }
            >
              <option value="MANUAL">
                Администратор подтверждает базу химчистки
              </option>
              <option value="PROPORTIONAL">
                Пропорционально стоимости услуг
              </option>
              <option value="CLEAN_FIRST">
                Сначала уменьшить стоимость химчистки
              </option>
            </select>
          </label>
        </div>

        {/* Подарки */}
        <div>
          <span className="label">Подарочные баллы</span>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumField
              label="Приветственные, баллов"
              hint="значение по умолчанию при подключении клиента"
              value={values.welcomeBonus}
              onChange={(v) => set("welcomeBonus", v)}
            />
            <NumField
              label="Живут, дней"
              value={values.welcomeTtlDays}
              onChange={(v) => set("welcomeTtlDays", Math.max(1, v))}
            />
            <div className="sm:col-span-2">
              <label className="label" htmlFor="loy-presets">
                Быстрый выбор приветственных
              </label>
              <input
                id="loy-presets"
                className="input"
                placeholder="200, 300, 500, 1000"
                value={(values.welcomePresets ?? []).join(", ")}
                onChange={(e) =>
                  set(
                    "welcomePresets",
                    e.target.value
                      .split(",")
                      .map((p) => Number.parseInt(p.trim(), 10))
                      .filter((n) => Number.isFinite(n) && n >= 0)
                      .slice(0, 8),
                  )
                }
              />
              <p className="mt-1 text-xs text-ink-900/40">
                кнопки в карточке клиента; свою сумму админ вписывает там же
              </p>
            </div>
            <NumField
              label="За отзыв, баллов"
              hint="начисляет менеджер кнопкой в карточке клиента"
              value={values.reviewBonus}
              onChange={(v) => set("reviewBonus", v)}
            />
            <NumField
              label="Ко дню рождения, баллов"
              hint="начисляются за 7 дней до даты"
              value={values.birthdayBonus}
              onChange={(v) => set("birthdayBonus", v)}
            />
            <NumField
              label="Живут, дней"
              value={values.birthdayTtlDays}
              onChange={(v) => set("birthdayTtlDays", Math.max(1, v))}
            />
          </div>
        </div>

        {/* Рефералы */}
        <div>
          <span className="label">Реферальная программа</span>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumField
              label="Приглашённому, скидка %"
              hint="на первый заказ, применяется автоматически"
              value={values.referralInviteeDiscountPct}
              onChange={(v) =>
                set("referralInviteeDiscountPct", Math.min(100, Math.max(0, v)))
              }
            />
            <NumField
              label="Пригласившему, баллов"
              hint="после выдачи первого заказа друга"
              value={values.referralInviter}
              onChange={(v) => set("referralInviter", v)}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-sand-200 pt-4">
          <p className="text-xs text-ink-900/40">
            Кэшбэк начисляется при выдаче заказа — только с суммы, оплаченной
            деньгами.
          </p>
          <button
            type="submit"
            className="btn-primary shrink-0"
            disabled={save.isPending}
          >
            {save.isPending ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      </form>
    </div>
  );
}

function CompanyEditor() {
  const settings = useSettings();
  const save = useSaveSetting();
  const [values, setValues] = useState<CompanySettings>({
    paymentQrPayload: "",
    name: "",
    legalName: "",
    phone: "",
    email: "",
    address: "",
    inn: "",
    reviewLink: "",
    telegramGroupChatId: "",
  });

  useEffect(() => {
    const raw = settings.data?.company;
    const parsed = companySettings.safeParse(raw);
    if (parsed.success) setValues(parsed.data);
  }, [settings.data]);

  const set = (k: keyof CompanySettings, v: string) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  return (
    <div className="card p-5">
      <h2 className="mb-4 text-lg font-semibold">Компания</h2>
      <label className="label mb-4">
        ID рабочей группы Telegram
        <input
          className="input mt-1"
          value={values.telegramGroupChatId}
          onChange={(e) => set("telegramGroupChatId", e.target.value)}
          placeholder="Например: -1001234567890"
          maxLength={64}
        />
        <span className="mt-1 block text-xs text-ink-900/60">
          Добавьте бота CRM в группу и разрешите ему отправку документов.
        </span>
      </label>
      <label className="label mb-4">
        QR-код оплаты по умолчанию
        <input
          className="input mt-1"
          value={values.paymentQrPayload}
          onChange={(e) => set("paymentQrPayload", e.target.value)}
          placeholder="Ссылка или данные QR-кода — можно заполнить позже"
          maxLength={2000}
        />
      </label>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          await save.mutateAsync({ key: "company", value: values });
          toast("Настройки компании сохранены");
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            aria-label="Название компании"
            className="input"
            placeholder="Название"
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
          />
          <input
            aria-label="Юридическое лицо"
            className="input"
            placeholder="ИП Иванов Иван Иванович — для документов"
            value={values.legalName}
            onChange={(e) => set("legalName", e.target.value)}
          />
          <input
            aria-label="Телефон"
            className="input"
            placeholder="Телефон"
            value={values.phone}
            onChange={(e) => set("phone", e.target.value)}
          />
          <input
            aria-label="Email"
            className="input"
            placeholder="Email"
            value={values.email}
            onChange={(e) => set("email", e.target.value)}
          />
          <input
            aria-label="ИНН"
            className="input"
            placeholder="ИНН"
            value={values.inn}
            onChange={(e) => set("inn", e.target.value)}
          />
        </div>
        <input
          aria-label="Адрес"
          className="input"
          placeholder="Адрес"
          value={values.address}
          onChange={(e) => set("address", e.target.value)}
        />
        <div>
          <input
            aria-label="Ссылка на отзывы"
            className="input"
            placeholder="Ссылка на отзывы — например, карточка в Яндекс.Картах"
            value={values.reviewLink}
            onChange={(e) => set("reviewLink", e.target.value)}
          />
          <p className="mt-1.5 text-xs text-ink-900/45">
            Подставляется в готовый текст просьбы об отзыве — он появляется в
            ленте клиента после выдачи заказа с пометкой «взять отзыв».
          </p>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="btn-primary"
            disabled={save.isPending}
          >
            Сохранить
          </button>
        </div>
      </form>
    </div>
  );
}
