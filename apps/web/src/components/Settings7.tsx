/**
 * Блоки настроек доработки 7 (модули, уведомления, касса, филиалы, выгрузка).
 *
 * Отдельный файл, а не правки SettingsPage: доработка не согласована с
 * заказчиком, и её часть настроек должна убираться одним движением. Страница
 * настроек знает о ней ровно одну строку.
 *
 * Главный блок здесь — «Модули»: он и есть выключатель всей доработки.
 */
import {
  FEATURE_DEFAULTS,
  FEATURE_HINTS,
  FEATURE_KEYS,
  FEATURE_LABELS,
  type FeatureKey,
  FISCAL_DEFAULTS,
  type FiscalSettings,
  NOTIFY_DEFAULTS,
  NOTIFY_EVENTS,
  NOTIFY_VARS,
  type NotifySettings,
  TAX_SYSTEMS,
  VAT_RATES,
  type BranchInput,
  branchInput,
  fiscalSettings,
  notifySettings,
  notifyTemplateFor,
} from "@crmbase/shared";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { money } from "../lib/format";
import {
  useBranches,
  useDeleteBranch,
  useExchangePreview,
  useFeatures,
  useFiscalSettings,
  useFiscalStatus,
  useNotifySettings,
  useResetFeatures,
  useSaveBranch,
  useSaveFeatures,
  useSaveFiscalSettings,
  useSaveNotifySettings,
} from "../lib/queries7";
import type { BranchRow } from "../lib/types7";
import { toast } from "../lib/toast";
import { ConfirmDialog, Modal } from "./Modal";
import { Loading } from "./ui";

// ═════════════════════════ Модули ═════════════════════════

/**
 * Переключатели десяти модулей доработки. Это единственное место, где
 * функциональность появляется в CRM: пока тумблер выключен, раздела нет в
 * меню, а его API отвечает 404.
 */
export function ModulesEditor() {
  const features = useFeatures();
  const save = useSaveFeatures();
  const reset = useResetFeatures();
  const [confirmReset, setConfirmReset] = useState(false);

  const flags = features.data ?? FEATURE_DEFAULTS;
  const onCount = FEATURE_KEYS.filter((k) => flags[k]).length;

  if (features.isLoading) return <Loading />;

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Модули</h2>
          <p className="text-sm text-ink-900/45">
            Доработка не согласована с заказчиком: всё выключено, пока вы не
            включите нужное сами
          </p>
        </div>
        <span className="badge shrink-0 bg-sand-100 text-ink-900/60">
          включено: {onCount} из {FEATURE_KEYS.length}
        </span>
      </div>

      <div className="divide-y divide-sand-100">
        {FEATURE_KEYS.map((key: FeatureKey) => (
          <label
            key={key}
            className="flex cursor-pointer items-start gap-3 py-3"
          >
            <input
              type="checkbox"
              className="mt-1"
              checked={flags[key]}
              disabled={save.isPending}
              onChange={async (e) => {
                await save.mutateAsync({ [key]: e.target.checked });
                toast(
                  e.target.checked
                    ? `Модуль «${FEATURE_LABELS[key]}» включён`
                    : `Модуль «${FEATURE_LABELS[key]}» выключен`,
                );
              }}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium">
                {FEATURE_LABELS[key]}
              </span>
              <span className="block text-xs text-ink-900/45">
                {FEATURE_HINTS[key]}
              </span>
            </span>
          </label>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-sand-100 pt-4">
        <p className="text-xs text-ink-900/40">
          Выключение не удаляет данные — раздел просто исчезает из CRM.
        </p>
        <button
          type="button"
          className="btn-ghost shrink-0 text-rose-600"
          disabled={onCount === 0 || reset.isPending}
          onClick={() => setConfirmReset(true)}
        >
          Выключить всё
        </button>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Выключить все модули доработки?"
        message="Разделы исчезнут из меню, автоматика перестанет работать. Данные останутся в базе — при повторном включении всё вернётся."
        confirmLabel="Выключить"
        onCancel={() => setConfirmReset(false)}
        onConfirm={async () => {
          await reset.mutateAsync();
          setConfirmReset(false);
          toast("Все модули доработки выключены");
        }}
      />
    </div>
  );
}

// ═════════════════════════ Автоуведомления ═════════════════════════

export function NotifyEditor() {
  const enabled = useFeatures().data?.notify ?? false;
  const cfg = useNotifySettings(enabled);
  const save = useSaveNotifySettings();
  const [values, setValues] = useState<NotifySettings>(NOTIFY_DEFAULTS);

  useEffect(() => {
    const parsed = notifySettings.safeParse(cfg.data);
    if (parsed.success) setValues(parsed.data);
  }, [cfg.data]);

  if (!enabled) return null;
  if (cfg.isLoading) return <Loading />;

  const set = <K extends keyof NotifySettings>(k: K, v: NotifySettings[K]) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  const setTemplate = (
    event: string,
    patch: { enabled?: boolean; text?: string },
  ) =>
    setValues((prev) => {
      const current = notifyTemplateFor(
        event as (typeof NOTIFY_EVENTS)[number]["code"],
        prev,
      );
      return {
        ...prev,
        templates: { ...prev.templates, [event]: { ...current, ...patch } },
      };
    });

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Автоуведомления клиенту</h2>
          <p className="text-sm text-ink-900/45">
            Сообщение уходит в канал, где клиент уже писал; если нигде — SMS
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={values.enabled}
            onChange={(e) => set("enabled", e.target.checked)}
          />
          Отправлять
        </label>
      </div>

      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const parsed = notifySettings.safeParse(values);
          if (!parsed.success) {
            toast("Проверьте значения параметров", "error");
            return;
          }
          await save.mutateAsync(parsed.data);
          toast("Настройки уведомлений сохранены");
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="label mb-1 block">Не беспокоить с</span>
            <input
              className="input"
              inputMode="numeric"
              value={String(values.quietFrom)}
              onChange={(e) =>
                set(
                  "quietFrom",
                  Math.min(23, Number(e.target.value.replace(/\D/g, "")) || 0),
                )
              }
            />
            <span className="mt-1 block text-xs text-ink-900/40">
              час, время МСК
            </span>
          </label>
          <label className="block">
            <span className="label mb-1 block">До</span>
            <input
              className="input"
              inputMode="numeric"
              value={String(values.quietTo)}
              onChange={(e) =>
                set(
                  "quietTo",
                  Math.min(23, Number(e.target.value.replace(/\D/g, "")) || 0),
                )
              }
            />
            <span className="mt-1 block text-xs text-ink-900/40">
              ночные письма ждут утра, а не теряются
            </span>
          </label>
          <label className="block">
            <span className="label mb-1 block">Напомнить забрать через</span>
            <input
              className="input"
              inputMode="numeric"
              value={String(values.pickupReminderDays)}
              onChange={(e) =>
                set(
                  "pickupReminderDays",
                  Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1),
                )
              }
            />
            <span className="mt-1 block text-xs text-ink-900/40">
              дней после готовности
            </span>
          </label>
        </div>

        <div>
          <span className="label">Тексты сообщений</span>
          <p className="mb-2 text-xs text-ink-900/40">
            Подстановки: {NOTIFY_VARS.map((v) => `{${v.key}}`).join(", ")}.
            Пустая подстановка просто исчезает из текста.
          </p>
          <div className="space-y-3">
            {NOTIFY_EVENTS.map((ev) => {
              const tpl = notifyTemplateFor(ev.code, values);
              return (
                <div key={ev.code} className="rounded-xl bg-sand-50 p-3">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={tpl.enabled}
                      onChange={(e) =>
                        setTemplate(ev.code, { enabled: e.target.checked })
                      }
                    />
                    <span>
                      <span className="block text-sm font-medium">
                        {ev.label}
                      </span>
                      <span className="block text-xs text-ink-900/45">
                        {ev.hint}
                      </span>
                    </span>
                  </label>
                  <textarea
                    className="input mt-2 min-h-20"
                    value={tpl.text}
                    disabled={!tpl.enabled}
                    onChange={(e) =>
                      setTemplate(ev.code, { text: e.target.value })
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>

        <button type="submit" className="btn-primary" disabled={save.isPending}>
          Сохранить
        </button>
      </form>
    </div>
  );
}

// ═════════════════════════ Онлайн-касса ═════════════════════════

export function FiscalEditor() {
  const enabled = useFeatures().data?.fiscal ?? false;
  const cfg = useFiscalSettings(enabled);
  const status = useFiscalStatus(enabled);
  const save = useSaveFiscalSettings();
  const [values, setValues] = useState<FiscalSettings>(FISCAL_DEFAULTS);

  useEffect(() => {
    const parsed = fiscalSettings.safeParse(cfg.data);
    if (parsed.success) setValues(parsed.data);
  }, [cfg.data]);

  if (!enabled) return null;
  if (cfg.isLoading) return <Loading />;

  const set = <K extends keyof FiscalSettings>(k: K, v: FiscalSettings[K]) =>
    setValues((prev) => ({ ...prev, [k]: v }));

  const st = status.data;
  const live = values.provider === "atol";

  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">Онлайн-касса (54-ФЗ)</h2>
        <p className="text-sm text-ink-900/45">
          Чеки по оплатам уходят оператору фискальных данных
        </p>
      </div>

      {/* Режим — самое важное на экране: в черновике наружу не уходит ничего */}
      <div
        className={
          live
            ? "mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800 ring-1 ring-rose-200"
            : "mb-4 rounded-xl bg-sand-100 p-3 text-sm text-ink-900/70"
        }
      >
        {live ? (
          <>
            <b>Боевой режим.</b> Чеки уходят в ОФД и попадают в налоговую.
            {st && !st.atolConfigured && (
              <>
                {" "}
                Ключи оператора не заданы в окружении — отправка не сработает.
              </>
            )}
          </>
        ) : (
          <>
            <b>Режим черновика.</b> Чек собирается и сохраняется в журнале, но
            наружу не отправляется. Безопасно для показа и проверки.
          </>
        )}
        {st && (st.errorCount > 0 || st.pendingCount > 0) && (
          <div className="mt-1">
            Не пробито: {st.errorCount} · ждут фискализации: {st.pendingCount}
          </div>
        )}
      </div>

      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const parsed = fiscalSettings.safeParse(values);
          if (!parsed.success) {
            toast("Проверьте параметры кассы", "error");
            return;
          }
          await save.mutateAsync(parsed.data);
          toast("Параметры кассы сохранены");
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label mb-1 block">Режим</span>
            <select
              className="input"
              value={values.provider}
              onChange={(e) =>
                set("provider", e.target.value as FiscalSettings["provider"])
              }
            >
              <option value="dryrun">Черновик (ничего не отправляем)</option>
              <option value="atol">АТОЛ Онлайн</option>
            </select>
          </label>
          <label className="block">
            <span className="label mb-1 block">Налогообложение</span>
            <select
              className="input"
              value={values.taxSystem}
              onChange={(e) =>
                set("taxSystem", e.target.value as FiscalSettings["taxSystem"])
              }
            >
              {TAX_SYSTEMS.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label mb-1 block">Ставка НДС</span>
            <select
              className="input"
              value={values.vat}
              onChange={(e) =>
                set("vat", e.target.value as FiscalSettings["vat"])
              }
            >
              {VAT_RATES.map((v) => (
                <option key={v.code} value={v.code}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label mb-1 block">Email отправителя чека</span>
            <input
              className="input"
              value={values.companyEmail}
              onChange={(e) => set("companyEmail", e.target.value)}
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="label mb-1 block">Место расчётов</span>
            <input
              className="input"
              placeholder="Адрес точки или сайт"
              value={values.paymentAddress}
              onChange={(e) => set("paymentAddress", e.target.value)}
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="label mb-1 block">
              Название позиции для аванса
            </span>
            <input
              className="input"
              value={values.advanceName}
              onChange={(e) => set("advanceName", e.target.value)}
            />
            <span className="mt-1 block text-xs text-ink-900/40">
              Частичная оплата пробивается одной строкой — состав работ в такой
              чек по закону не попадает
            </span>
          </label>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={values.autoOnPayment}
            onChange={(e) => set("autoOnPayment", e.target.checked)}
          />
          <span>
            Пробивать чек автоматически при внесении оплаты
            <span className="block text-xs text-ink-900/40">
              Недоступный оператор не помешает принять деньги: ошибка попадёт в
              журнал чеков, оплата сохранится
            </span>
          </span>
        </label>

        <p className="text-xs text-ink-900/40">
          Логин и пароль оператора живут в окружении сервера, а не в базе: ключи
          от кассы не место хранить рядом с настройками интерфейса.
        </p>

        <button type="submit" className="btn-primary" disabled={save.isPending}>
          Сохранить
        </button>
      </form>
    </div>
  );
}

// ═════════════════════════ Филиалы и выгрузка ═════════════════════════

const EMPTY_BRANCH: BranchInput = {
  name: "",
  code: "",
  address: "",
  phone: "",
  active: true,
  isDefault: false,
};

export function BranchesEditor() {
  const enabled = useFeatures().data?.branches ?? false;
  const branches = useBranches(enabled);
  const save = useSaveBranch();
  const remove = useDeleteBranch();
  const [edit, setEdit] = useState<BranchRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [values, setValues] = useState<BranchInput>(EMPTY_BRANCH);
  const [toDelete, setToDelete] = useState<BranchRow | null>(null);

  if (!enabled) return null;

  const open = (row: BranchRow | null) => {
    setEdit(row);
    setCreating(!row);
    setValues(
      row
        ? {
            name: row.name,
            code: row.code,
            address: row.address ?? "",
            phone: row.phone ?? "",
            active: row.active,
            isDefault: row.isDefault,
          }
        : EMPTY_BRANCH,
    );
  };

  const rows = branches.data ?? [];

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Филиалы</h2>
          <p className="text-sm text-ink-900/45">
            Точки приёма для раздельной выручки и выгрузки в 1С
          </p>
        </div>
        <button
          type="button"
          className="btn-outline shrink-0"
          onClick={() => open(null)}
        >
          Добавить
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-900/45">
          Филиалов нет. Пока их нет, заказы и расходы просто не привязаны к
          точке — CRM работает как раньше.
        </p>
      ) : (
        <div className="divide-y divide-sand-100">
          {rows.map((b) => (
            <div key={b.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {b.name}
                  {b.isDefault && (
                    <span className="badge ml-2 bg-brand-50 text-brand-600">
                      по умолчанию
                    </span>
                  )}
                  {!b.active && (
                    <span className="badge ml-2 bg-sand-100 text-ink-900/50">
                      выключен
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-ink-900/40">
                  {[b.code, b.address, b._count && `заказов: ${b._count.deals}`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => open(b)}
              >
                Изменить
              </button>
              <button
                type="button"
                className="btn-ghost text-rose-600"
                onClick={() => setToDelete(b)}
              >
                Удалить
              </button>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={creating || !!edit}
        onClose={() => {
          setEdit(null);
          setCreating(false);
        }}
        title={edit ? "Филиал" : "Новый филиал"}
      >
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const parsed = branchInput.safeParse(values);
            if (!parsed.success) {
              toast(
                parsed.error.issues[0]?.message ?? "Проверьте поля",
                "error",
              );
              return;
            }
            await save.mutateAsync({ id: edit?.id, data: parsed.data });
            setEdit(null);
            setCreating(false);
            toast("Филиал сохранён");
          }}
        >
          <label className="block">
            <span className="label mb-1 block">Название</span>
            <input
              className="input"
              value={values.name}
              onChange={(e) =>
                setValues((v) => ({ ...v, name: e.target.value }))
              }
            />
          </label>
          <label className="block">
            <span className="label mb-1 block">Код</span>
            <input
              className="input"
              placeholder="nevsky"
              value={values.code}
              onChange={(e) =>
                setValues((v) => ({ ...v, code: e.target.value }))
              }
            />
            <span className="mt-1 block text-xs text-ink-900/40">
              Латиница и цифры — код уходит в выгрузку для бухгалтерии
            </span>
          </label>
          <label className="block">
            <span className="label mb-1 block">Адрес</span>
            <input
              className="input"
              value={values.address ?? ""}
              onChange={(e) =>
                setValues((v) => ({ ...v, address: e.target.value }))
              }
            />
          </label>
          <label className="block">
            <span className="label mb-1 block">Телефон</span>
            <input
              className="input"
              value={values.phone ?? ""}
              onChange={(e) =>
                setValues((v) => ({ ...v, phone: e.target.value }))
              }
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={values.active}
              onChange={(e) =>
                setValues((v) => ({ ...v, active: e.target.checked }))
              }
            />
            Работает
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={values.isDefault}
              onChange={(e) =>
                setValues((v) => ({ ...v, isDefault: e.target.checked }))
              }
            />
            Филиал по умолчанию для новых заказов
          </label>
          <button
            type="submit"
            className="btn-primary w-full"
            disabled={save.isPending}
          >
            Сохранить
          </button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить филиал?"
        message={`Филиал «${toDelete?.name ?? ""}» будет удалён. Если к нему привязаны заказы, удаление не пройдёт — выключите его вместо этого.`}
        confirmLabel="Удалить"
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await remove.mutateAsync(toDelete.id);
          setToDelete(null);
        }}
      />
    </div>
  );
}

/** Первое число текущего месяца — период выгрузки по умолчанию. */
function monthStart(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

export function ExchangeBlock() {
  const enabled = useFeatures().data?.branches ?? false;
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState("");
  const preview = useExchangePreview({ from, to: to || undefined }, enabled);
  const [busy, setBusy] = useState(false);

  if (!enabled) return null;

  /**
   * Скачивание файла. Обычной ссылкой не обойтись: API требует токен в
   * заголовке, а `<a href>` его не отправит — поэтому забираем тело запросом
   * и отдаём браузеру объектной ссылкой.
   */
  const download = async (kind: "deals.xml" | "deals.csv" | "payments.csv") => {
    setBusy(true);
    try {
      const params = new URLSearchParams({ from, ...(to ? { to } : {}) });
      const blob = await api.getBlob(`/exchange/1c/${kind}?${params}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${kind.startsWith("deals") ? "Реализация" : "Оплаты"}_${from}.${kind.split(".")[1]}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast("Не удалось сформировать файл", "error");
    } finally {
      setBusy(false);
    }
  };

  const p = preview.data;

  return (
    <div className="card p-5">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">Выгрузка для 1С</h2>
        <p className="text-sm text-ink-900/45">
          Реализация и оплаты за период файлом — загружается в 1С обработкой
          «Загрузка из CommerceML»
        </p>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label mb-1 block">С даты</span>
          <input
            type="date"
            className="input"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="label mb-1 block">По дату</span>
          <input
            type="date"
            className="input"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <span className="mt-1 block text-xs text-ink-900/40">
            пусто — по сегодня
          </span>
        </label>
      </div>

      {p && (
        <div className="mb-4 rounded-xl bg-sand-50 p-3 text-sm">
          В выгрузку попадёт: заказов {p.deals} на {money(p.amount)}, оплат{" "}
          {p.payments} на {money(p.paid)}.
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void download("deals.xml")}
        >
          ⬇ Реализация (XML)
        </button>
        <button
          type="button"
          className="btn-outline"
          disabled={busy}
          onClick={() => void download("deals.csv")}
        >
          ⬇ Заказы (CSV)
        </button>
        <button
          type="button"
          className="btn-outline"
          disabled={busy}
          onClick={() => void download("payments.csv")}
        >
          ⬇ Оплаты (CSV)
        </button>
      </div>
    </div>
  );
}
