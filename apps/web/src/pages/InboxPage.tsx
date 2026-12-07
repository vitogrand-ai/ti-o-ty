import {
  CHANNEL_COLORS,
  CHANNEL_LABELS,
  type ChannelType,
  formatPhone,
  LEAD_KIND_LABELS,
  LEAD_STATUS_LABELS,
  type LeadKind,
  type LeadStatus,
  LOST_REASONS,
} from "@crmbase/shared";
import { useNavigate, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorState, Loading, PageHeader, Spinner } from "../components/ui";
import { InboxAttachment } from "../components/InboxAttachment";
import { date, dateTime } from "../lib/format";
import {
  useArchiveDeadConversations,
  useChannelsStatus,
  useClients,
  useAssistDraft,
  useAssistStatus,
  useConversation,
  useConversations,
  useDeadConversations,
  useHideConversation,
  useLinkConversation,
  useMarkAllRead,
  useMarkRead,
  useRenameConversation,
  useSendMessage,
  useSnoozeConversation,
  useSources,
  useUpdateLead,
} from "../lib/queries";
import { toast } from "../lib/toast";
import {
  CareTemplates,
  CareTasks,
  CarePreferences,
  hasCarePlaceholders,
} from "../components/CustomerCare";
import type { Conversation, DialogQuality } from "../lib/types";

/** Порядок чипов-фильтров каналов */
const CHANNEL_ORDER: ChannelType[] = [
  "TELEGRAM",
  "WHATSAPP",
  "INSTAGRAM",
  "AVITO",
  "VK",
  "MAX",
  "EMAIL",
  "CALL",
  "WEB",
  "OTHER",
];

/** Цветной кружок-аватар с буквой канала/имени */
function Avatar({ channel, name }: { channel: ChannelType; name: string }) {
  const color = CHANNEL_COLORS[channel];
  const letter = (name || "?").trim().charAt(0).toUpperCase();
  return (
    <span
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-white"
      style={{ backgroundColor: color }}
      title={CHANNEL_LABELS[channel]}
    >
      {letter}
    </span>
  );
}

/** Подложка входящих сообщений в цвет канала — иначе белый пузырь теряется на фоне */
function inBubbleStyle(channel: ChannelType): CSSProperties {
  const color = CHANNEL_COLORS[channel];
  // inset-обводка вместо ring + мягкая тень как у shadow-sm (inline-стиль перекрывает класс)
  return {
    backgroundColor: `${color}14`,
    boxShadow: `inset 0 0 0 1px ${color}4d, 0 1px 2px 0 rgb(0 0 0 / 0.05)`,
  };
}

function ChannelTag({ channel }: { channel: ChannelType }) {
  const color = CHANNEL_COLORS[channel];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ backgroundColor: `${color}1a`, color }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: color }}
      />
      {CHANNEL_LABELS[channel]}
    </span>
  );
}

export function InboxPage() {
  const sp = useSearch({ strict: false }) as { open?: string };
  const navigate = useNavigate();

  const [channel, setChannel] = useState<ChannelType | "">("");
  const [activeId, setActiveId] = useState<string | undefined>(sp.open);
  // На телефоне видно ЛИБО список, ЛИБО переписку. Открыт ли диалог поверх списка:
  const [mobileThreadOpen, setMobileThreadOpen] = useState<boolean>(!!sp.open);
  // Поиск по списку диалогов: имя, @ник, телефон, текст последнего сообщения
  const [query, setQuery] = useState("");
  // Архив: диалоги, убранные из инбокса вручную или уборкой
  const [showHidden, setShowHidden] = useState(false);
  // Во весь экран — когда переписки много и колонки списка мало
  const [expanded, setExpanded] = useState(false);

  const channels = useChannelsStatus();
  const conversations = useConversations({
    channel: channel || undefined,
    hidden: showHidden ? "true" : undefined,
  });
  const all = conversations.data ?? [];
  const markAll = useMarkAllRead();

  // Уборка мёртвых диалогов: за сколько дней считаем «мёртвым» и что найдётся
  const [deadDays, setDeadDays] = useState(7);
  const [deadOpen, setDeadOpen] = useState(false);
  const dead = useDeadConversations(deadDays);
  const archiveDead = useArchiveDeadConversations();

  // Фильтр на клиенте: список уже загружен целиком, ходить на сервер незачем
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return all;
    const digits = q.replace(/\D/g, "");
    return all.filter((c) => {
      const hay = [
        c.contactName,
        c.contactHandle,
        c.client?.name,
        c.client?.phone,
        c.lastMessageText,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (hay.includes(q)) return true;
      // Телефон ищем по цифрам: «+7 911…» найдётся и по «911»
      if (digits.length >= 3) {
        const phones = [c.contactHandle, c.client?.phone]
          .filter(Boolean)
          .join(" ")
          .replace(/\D/g, "");
        if (phones.includes(digits)) return true;
      }
      return false;
    });
  }, [all, query]);

  const unreadTotal = all.reduce((s, c) => s + c.unread, 0);

  // Открыть диалог (на телефоне — переключиться на панель переписки)
  const openConversation = (id: string) => {
    setActiveId(id);
    setMobileThreadOpen(true);
  };

  // Открыть диалог из диплинка (?open=). Параметр одноразовый: пока он висит
  // в адресе, повторный переход в ТОТ ЖЕ диалог не перезапускал бы эффект.
  useEffect(() => {
    if (sp.open) {
      setActiveId(sp.open);
      setMobileThreadOpen(true);
      navigate({
        to: "/inbox",
        search: () => ({ open: undefined }),
        replace: true,
      });
    }
  }, [sp.open, navigate]);

  // Если ничего не выбрано — берём первый в списке
  useEffect(() => {
    if (!activeId && list.length) setActiveId(list[0]?.id);
  }, [activeId, list]);

  return (
    <div>
      {!expanded && (
        <>
          <PageHeader
            title="Диалоги"
            subtitle="Единый инбокс по всем каналам: переписка, ответы, привязка к клиентам"
          />

          {/* Чипы-фильтры каналов со счётчиками */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <FilterChip
              active={channel === ""}
              onClick={() => setChannel("")}
              label="Все"
              count={list.length && channel === "" ? list.length : undefined}
            />
            {CHANNEL_ORDER.map((ch) => {
              const info = channels.data?.find((x) => x.channel === ch);
              return (
                <FilterChip
                  key={ch}
                  active={channel === ch}
                  onClick={() => setChannel(ch)}
                  label={CHANNEL_LABELS[ch]}
                  color={CHANNEL_COLORS[ch]}
                  count={info?.conversations || undefined}
                  connected={
                    info?.health
                      ? info.health.status === "ok"
                      : info?.configured
                  }
                />
              );
            })}
          </div>
        </>
      )}

      <div
        className={clsx(
          "grid grid-cols-1 grid-rows-1 overflow-hidden border border-sand-200 bg-white",
          expanded
            ? "fixed inset-0 z-40 rounded-none md:grid-cols-[24rem_1fr]"
            : "h-[calc(100vh-15rem)] min-h-[460px] rounded-2xl shadow-card md:grid-cols-[20rem_1fr]",
        )}
      >
        {/* Список диалогов: на телефоне скрыт, когда открыт диалог */}
        <div
          className={
            "min-h-0 flex-col border-r border-sand-200 md:flex " +
            (mobileThreadOpen ? "hidden" : "flex")
          }
        >
          {/* Поиск + массовые действия по списку */}
          <div className="space-y-2 border-b border-sand-200 p-2.5">
            <input
              className="input py-2 text-sm"
              placeholder="Поиск: имя, @ник, телефон, текст…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-brand-600 transition-colors hover:bg-brand-50 disabled:opacity-40"
                onClick={() => markAll.mutate(channel || undefined)}
                disabled={!unreadTotal || markAll.isPending}
                title="Снять непрочитанные во всех диалогах текущего фильтра"
              >
                ✓ Прочитать все{unreadTotal ? ` (${unreadTotal})` : ""}
              </button>
              <button
                type="button"
                className={clsx(
                  "rounded-lg px-2 py-1 text-[11px] font-medium transition-colors",
                  showHidden
                    ? "bg-ink-900 text-white"
                    : "text-ink-900/50 hover:bg-sand-100",
                )}
                onClick={() => {
                  setShowHidden((v) => !v);
                  setActiveId(undefined);
                }}
                title="Диалоги, убранные из инбокса"
              >
                🗄 Архив
              </button>
              {/* Мёртвые диалоги: убрать в архив пачкой, не разбирая по одному */}
              <button
                type="button"
                className={clsx(
                  "rounded-lg px-2 py-1 text-[11px] font-medium transition-colors",
                  deadOpen
                    ? "bg-ink-900 text-white"
                    : "text-ink-900/50 hover:bg-sand-100",
                )}
                onClick={() => setDeadOpen((v) => !v)}
                title="Убрать в архив диалоги, которые давно без движения"
              >
                🧹 Мёртвые
              </button>
              <span className="ml-auto pr-1 text-[11px] text-ink-900/35">
                {list.length}
              </span>
            </div>

            {/* Панель уборки: сначала показываем, что именно уедет в архив */}
            {deadOpen && (
              <div className="rounded-xl border border-sand-200 bg-sand-50/70 p-2.5 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className="text-ink-900/60">Без движения дольше</span>
                  <select
                    className="input !w-auto py-1 text-[11px]"
                    value={deadDays}
                    onChange={(e) => setDeadDays(Number(e.target.value))}
                  >
                    <option value={7}>7 дней</option>
                    <option value={14}>14 дней</option>
                    <option value={30}>30 дней</option>
                    <option value={60}>60 дней</option>
                    <option value={90}>90 дней</option>
                  </select>
                </div>
                <p className="mt-1.5 text-ink-900/55">
                  Найдено:{" "}
                  <b className="text-ink-900">{dead.data?.count ?? 0}</b>{" "}
                  диалог. (из них без ответа: {dead.data?.unread ?? 0}).
                  Успешные не трогаем; переписка сохранится — напишут снова,
                  диалог вернётся сам.
                </p>
                {/* Короткий порог безопасен только потому, что договорённости
                    защищены: иначе «перезвоните через месяц» уехало бы в архив */}
                {((dead.data?.snoozed ?? 0) > 0 ||
                  (dead.data?.withTasks ?? 0) > 0) && (
                  <p className="mt-1 rounded-lg bg-white px-2 py-1.5 text-ink-900/55 ring-1 ring-sand-200">
                    Под защитой:{" "}
                    {(dead.data?.snoozed ?? 0) > 0 && (
                      <b className="text-ink-900">
                        {dead.data?.snoozed} отложенных
                      </b>
                    )}
                    {(dead.data?.snoozed ?? 0) > 0 &&
                      (dead.data?.withTasks ?? 0) > 0 &&
                      " · "}
                    {(dead.data?.withTasks ?? 0) > 0 && (
                      <b className="text-ink-900">
                        {dead.data?.withTasks} с напоминанием
                      </b>
                    )}{" "}
                    — их уборка не заденет.
                  </p>
                )}
                <button
                  type="button"
                  className="btn-outline mt-2 w-full py-1 text-[11px]"
                  disabled={!dead.data?.count || archiveDead.isPending}
                  onClick={async () => {
                    const n = dead.data?.count ?? 0;
                    if (
                      !window.confirm(
                        `Убрать в архив ${n} диалог. без движения дольше ${deadDays} дн.? Счётчик «без ответа» очистится, переписка останется.`,
                      )
                    )
                      return;
                    const res = await archiveDead.mutateAsync(deadDays);
                    toast(`В архив убрано диалогов: ${res.updated}`);
                    setDeadOpen(false);
                  }}
                >
                  {archiveDead.isPending
                    ? "Убираем…"
                    : `Убрать в архив (${dead.data?.count ?? 0})`}
                </button>
              </div>
            )}
          </div>

          <ConversationList
            items={list}
            loading={conversations.isLoading}
            error={conversations.isError}
            activeId={activeId}
            onPick={openConversation}
            onRetry={() => conversations.refetch()}
            emptyText={
              query.trim()
                ? "Ничего не найдено"
                : showHidden
                  ? "Архив пуст"
                  : "Диалогов пока нет"
            }
          />
        </div>

        {/* Переписка: на телефоне видна только когда открыт диалог */}
        <div
          className={
            "min-h-0 min-w-0 flex-col md:flex " +
            (mobileThreadOpen ? "flex" : "hidden")
          }
        >
          <ThreadView
            id={activeId}
            expanded={expanded}
            onToggleExpand={() => setExpanded((v) => !v)}
            onBack={() => setMobileThreadOpen(false)}
            onHidden={() => setActiveId(undefined)}
            onOpenClient={(cid) => {
              setExpanded(false);
              navigate({ to: "/clients", search: { open: cid } });
            }}
          />
        </div>
      </div>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  label,
  count,
  color,
  connected,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: number;
  color?: string;
  connected?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
        active
          ? "bg-ink-900 text-white"
          : "bg-white text-ink-900/60 hover:bg-sand-200/60",
      )}
    >
      {color && (
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: color }}
        />
      )}
      {label}
      {count !== undefined && (
        <span
          className={clsx(
            "text-xs",
            active ? "text-white/60" : "text-ink-900/40",
          )}
        >
          {count}
        </span>
      )}
      {connected === false && (
        <span
          className="ml-0.5 text-[10px] text-ink-900/30"
          title="Канал ещё не подключён"
        >
          ○
        </span>
      )}
    </button>
  );
}

function ConversationList({
  items,
  loading,
  error,
  activeId,
  onPick,
  onRetry,
  emptyText = "Диалогов пока нет",
}: {
  items: Conversation[];
  loading: boolean;
  error?: boolean;
  activeId?: string;
  onPick: (id: string) => void;
  onRetry?: () => void;
  emptyText?: string;
}) {
  if (error) return <ErrorState onRetry={onRetry} />;
  if (loading) return <Loading />;
  if (!items.length)
    return (
      <div className="grid flex-1 place-items-center p-6 text-center text-sm text-ink-900/40">
        {emptyText}
      </div>
    );
  return (
    <div className="flex-1 overflow-y-auto">
      {items.map((c) => {
        const active = c.id === activeId;
        // Как и в треде: связан с клиентом — показываем имя из его карточки
        const name =
          c.client?.name ||
          c.contactName ||
          handleLabel(c.contactHandle) ||
          "Контакт";
        return (
          <button
            type="button"
            key={c.id}
            onClick={() => onPick(c.id)}
            className={clsx(
              "flex w-full items-start gap-3 border-b border-sand-100 px-3.5 py-3 text-left transition-colors",
              active ? "bg-brand-50" : "hover:bg-sand-50",
            )}
          >
            <Avatar channel={c.channel} name={name} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold">{name}</span>
                <span className="shrink-0 text-[11px] text-ink-900/40">
                  {dateTime(c.lastMessageAt)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <ChannelTag channel={c.channel} />
                {c.client && (
                  <span
                    className="text-[11px] text-emerald-600"
                    title="Привязан к клиенту"
                  >
                    ● клиент
                  </span>
                )}
                {c.careDue && (
                  <span
                    className="text-[11px] font-semibold text-amber-700"
                    title="Наступил срок задачи"
                  >
                    ● Связаться
                  </span>
                )}
                {c.lastDirection === "IN" && !c.closed && (
                  <span
                    className="text-[11px] font-medium text-rose-600"
                    title="Ждёт нашего ответа"
                  >
                    ⏱ {waitLabel(c.lastMessageAt)}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-xs text-ink-900/50">
                  {c.lastDirection === "OUT" && "Вы: "}
                  {c.lastMessageText}
                </p>
                {c.unread > 0 && (
                  <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold text-white">
                    {c.unread}
                  </span>
                )}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** Сколько диалог ждёт ответа: «5 мин» / «2 ч» / «3 дн» */
function waitLabel(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ч`;
  return `${Math.floor(h / 24)} дн`;
}

// Сколько последних сообщений рендерим сразу (длинные переписки не грузят DOM).
const MESSAGES_WINDOW = 60;

export function ThreadView({
  id,
  onOpenClient,
  onBack,
  onHidden,
  expanded,
  onToggleExpand,
  embedded = false,
}: {
  id?: string;
  embedded?: boolean;
  onOpenClient: (clientId: string) => void;
  onBack?: () => void;
  onHidden?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
}) {
  const convo = useConversation(id);
  const send = useSendMessage();
  const assist = useAssistStatus();
  const draft = useAssistDraft();
  const markRead = useMarkRead();
  const hide = useHideConversation();
  const [text, setText] = useState("");
  const [msgLimit, setMsgLimit] = useState(MESSAGES_WINDOW);
  const [note, setNote] = useState<string>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Авто-высота поля ввода под содержимое (до ~320px, дальше — прокрутка)
  // biome-ignore lint/correctness/useExhaustiveDependencies: высота зависит от text через scrollHeight
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [text]);

  const c = convo.data;
  const messages = c?.messages ?? [];
  useEffect(() => {
    if (c?.sendAvailability?.allowed) setNote(undefined);
  }, [c?.sendAvailability?.allowed]);
  // Окно: показываем последние msgLimit сообщений, старые — по кнопке.
  const shownMessages =
    msgLimit >= messages.length
      ? messages
      : messages.slice(messages.length - msgLimit);
  const hiddenCount = messages.length - shownMessages.length;

  // Отметить прочитанным + сбросить окно при открытии другого диалога
  // biome-ignore lint/correctness/useExhaustiveDependencies: срабатывает только на смену диалога, не на каждый рефетч
  useEffect(() => {
    if (c && c.unread > 0) markRead.mutate(c.id);
    setMsgLimit(MESSAGES_WINDOW);
    setText("");
    setNote(undefined);
  }, [c?.id]);

  // Автопрокрутка вниз к последнему сообщению
  // biome-ignore lint/correctness/useExhaustiveDependencies: прокручиваем при новом сообщении и смене диалога
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length, c?.id]);

  const collapse = expanded ? onToggleExpand : undefined;
  if (!id) return <EmptyThread onCollapse={collapse} />;
  if (convo.isLoading) return <Loading />;
  if (!c) return <EmptyThread onCollapse={collapse} />;

  // Имя берём из карточки клиента, если диалог с ней связан: переименовали
  // клиента — диалог должен называться так же, а не жить со старым именем
  // из профиля канала.
  const name =
    c.client?.name ||
    c.contactName ||
    handleLabel(c.contactHandle) ||
    "Контакт";

  /**
   * Черновик от ИИ: попадает в поле ввода, администратор правит и отправляет
   * сам. Уже набранный текст не затираем без спроса.
   */
  const askDraft = async () => {
    if (draft.isPending) return;
    if (
      text.trim() &&
      !window.confirm("Заменить набранный текст черновиком ИИ?")
    )
      return;
    setNote(undefined);
    try {
      const res = await draft.mutateAsync(c.id);
      setText(res.text);
      taRef.current?.focus();
    } catch (error) {
      setNote(
        error instanceof Error
          ? error.message
          : "Не получилось собрать черновик",
      );
    }
  };

  const submit = async () => {
    const t = text.trim();
    if (!t || send.isPending || c.sendAvailability?.allowed === false) return;
    setNote(undefined);
    try {
      const res = await send.mutateAsync({ id: c.id, text: t });
      if (res.delivered) setText("");
      if (res.note) setNote(res.note);
    } catch (error) {
      setNote(
        error instanceof Error
          ? error.message
          : "Не удалось отправить сообщение",
      );
      void convo.refetch();
    }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* Шапка диалога */}
      <div className="flex flex-wrap items-center gap-3 border-b border-sand-200 px-4 py-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="К списку диалогов"
            className="-ml-1 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-900/50 transition-colors hover:bg-sand-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 md:hidden"
          >
            ←
          </button>
        )}
        <Avatar channel={c.channel} name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold">{name}</span>
            <ChannelTag channel={c.channel} />
            <RenameButton convo={c} />
          </div>
          <p className="truncate text-xs text-ink-900/45">
            {handleLabel(c.contactHandle)}
            {/* Имя из канала, если оно отличается от того, что показываем */}
            {c.contactName && c.contactName !== name
              ? ` · в канале: ${c.contactName}`
              : ""}
          </p>
        </div>
        {!embedded && (
          <>
            <SnoozeButton convo={c} />
            {c.quality && <QualityBadge quality={c.quality} />}
            <ClientLink convo={c} onOpenClient={onOpenClient} />
            <button
              type="button"
              onClick={async () => {
                await hide.mutateAsync({ id: c.id, hidden: !c.closed });
                if (!c.closed) onHidden?.();
              }}
              disabled={hide.isPending}
              className="shrink-0 rounded-lg px-2 py-1.5 text-xs text-ink-900/45 transition-colors hover:bg-sand-100 hover:text-ink-900 disabled:opacity-40"
              title={
                c.closed
                  ? "Вернуть диалог в инбокс"
                  : "Убрать из инбокса (переписка сохранится; вернётся, если клиент напишет)"
              }
            >
              {c.closed ? "↩ Вернуть" : "🗄 В архив"}
            </button>
          </>
        )}
        {onToggleExpand && (
          <button
            type="button"
            onClick={onToggleExpand}
            className="hidden shrink-0 rounded-lg px-2 py-1.5 text-xs text-ink-900/45 transition-colors hover:bg-sand-100 hover:text-ink-900 md:block"
            title={expanded ? "Свернуть" : "Развернуть на весь экран"}
          >
            {expanded ? "⤡ Свернуть" : "⤢ Развернуть"}
          </button>
        )}
      </div>

      {/* Учёт лида: тип контакта, стадия, сумма, источник */}
      {!embedded && <LeadBar convo={c} />}

      {/* Сообщения */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-sand-50/40 px-4 py-4"
      >
        {hiddenCount > 0 && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setMsgLimit((n) => n + MESSAGES_WINDOW)}
              className="rounded-full bg-white px-3 py-1 text-xs font-medium text-brand-600 ring-1 ring-sand-200 transition-colors hover:bg-sand-50"
            >
              Показать более ранние ({hiddenCount})
            </button>
          </div>
        )}
        {shownMessages.map((m) => (
          <div
            key={m.id}
            className={clsx(
              "flex flex-col",
              m.direction === "OUT" ? "items-end" : "items-start",
            )}
          >
            <div
              className={clsx(
                "max-w-[78%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                m.direction === "OUT"
                  ? "rounded-br-md bg-brand-500 text-white"
                  : "rounded-bl-md text-ink-900",
              )}
              style={
                m.direction === "OUT" ? undefined : inBubbleStyle(c.channel)
              }
            >
              {m.text}
            </div>
            {/* Фото и файлы из канала: раньше от сообщения с фотографиями
                оставалось «[вложение]», и менеджер шёл смотреть переписку
                во ВКонтакте (доработка 6, п. 1) */}
            {!!m.attachments?.length && (
              <div className="mt-1.5 flex max-w-[78%] flex-wrap gap-1.5">
                {m.attachments.map((att, index) => (
                  <InboxAttachment
                    key={att.url}
                    messageId={m.id}
                    index={index}
                    attachment={att}
                  />
                ))}
              </div>
            )}
            <span className="mt-1 px-1 text-[11px] text-ink-900/35">
              {m.direction === "OUT" && m.author ? `${m.author} · ` : ""}
              {dateTime(m.createdAt)}
              {m.deliveryState === "FAILED" && (
                <span className="ml-2 text-red-700">Не доставлено</span>
              )}
            </span>
          </div>
        ))}
      </div>

      <CareTasks conversationId={c.id} />
      {/* Композер */}
      <div className="border-t border-sand-200 p-3">
        <CarePreferences conversationId={c.id} />
        <CareTemplates conversationId={c.id} onSelect={setText} />
        {c.sendAvailability?.allowed === false && (
          <p
            role="status"
            className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800"
          >
            {c.sendAvailability.reason}
          </p>
        )}
        {hasCarePlaceholders(text) && (
          <p className="mb-2 text-xs text-amber-800">
            Заполните поля в скобках перед отправкой.
          </p>
        )}
        {note && c.sendAvailability?.allowed !== false && (
          <p className="mb-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-700 ring-1 ring-amber-200">
            {note}
          </p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={taRef}
            className="input min-h-[44px] flex-1 resize-none overflow-y-auto py-2.5"
            placeholder="Написать сообщение…  (Enter — отправить)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            rows={1}
          />
          {assist.data?.configured && (
            <button
              type="button"
              className="btn-outline shrink-0 px-3"
              onClick={() => void askDraft()}
              disabled={draft.isPending}
              title="Черновик ответа от ИИ: появится в поле ввода, сам не отправится"
              aria-label="Черновик ответа от ИИ"
            >
              {draft.isPending ? <Spinner className="h-4 w-4" /> : "✨"}
            </button>
          )}
          <button
            type="button"
            className="btn-primary shrink-0"
            onClick={() => void submit()}
            disabled={
              !text.trim() ||
              hasCarePlaceholders(text) ||
              send.isPending ||
              c.sendAvailability?.allowed === false
            }
          >
            {send.isPending ? (
              <Spinner className="h-4 w-4 border-white/40 border-t-white" />
            ) : (
              "Отправить"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function EmptyThread({ onCollapse }: { onCollapse?: () => void }) {
  return (
    <div className="grid place-items-center p-10 text-center text-sm text-ink-900/40">
      <div>
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-2xl">
          💬
        </div>
        Выберите диалог слева
        {/* В полноэкранном режиме шапки диалога нет — даём выход отсюда */}
        {onCollapse && (
          <div className="mt-4">
            <button
              type="button"
              className="btn-outline text-xs"
              onClick={onCollapse}
            >
              ⤡ Свернуть
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const LEAD_KINDS = Object.keys(LEAD_KIND_LABELS) as LeadKind[];
const LEAD_STATUSES = Object.keys(LEAD_STATUS_LABELS) as LeadStatus[];
const LEAD_STATUS_TONE: Record<LeadStatus, string> = {
  NEW: "bg-sky-100 text-sky-700",
  IN_PROGRESS: "bg-amber-100 text-amber-700",
  WON: "bg-emerald-100 text-emerald-700",
  LOST: "bg-rose-100 text-rose-700",
};

/** Панель учёта лида в шапке переписки */
function LeadBar({ convo }: { convo: Conversation }) {
  const update = useUpdateLead();
  const sources = useSources();
  const [amount, setAmount] = useState(
    convo.expectedAmount != null ? String(convo.expectedAmount) : "",
  );

  // Поле суммы синхронизируем при переключении диалога
  // biome-ignore lint/correctness/useExhaustiveDependencies: сброс и при смене диалога (convo.id), и при обновлении суммы
  useEffect(() => {
    setAmount(convo.expectedAmount != null ? String(convo.expectedAmount) : "");
  }, [convo.id, convo.expectedAmount]);

  const saveAmount = () => {
    const next =
      amount.trim() === "" ? null : Number(amount.replace(/\s/g, ""));
    if (next != null && !Number.isFinite(next)) return;
    if ((next ?? null) === (convo.expectedAmount ?? null)) return;
    update.mutate({ id: convo.id, expectedAmount: next });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-sand-200 bg-sand-50/60 px-4 py-2">
      <select
        className="input !w-auto py-1.5 text-xs"
        value={convo.kind}
        onChange={(e) => update.mutate({ id: convo.id, kind: e.target.value })}
        title="Тип контакта"
      >
        {LEAD_KINDS.map((k) => (
          <option key={k} value={k}>
            {LEAD_KIND_LABELS[k]}
          </option>
        ))}
      </select>

      <select
        className={clsx(
          "input !w-auto rounded-full border-0 py-1.5 text-xs font-medium",
          LEAD_STATUS_TONE[convo.leadStatus],
        )}
        value={convo.leadStatus}
        onChange={(e) =>
          update.mutate({ id: convo.id, leadStatus: e.target.value })
        }
        title="Стадия"
      >
        {LEAD_STATUSES.map((s) => (
          <option key={s} value={s}>
            {LEAD_STATUS_LABELS[s]}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 text-xs text-ink-900/45">
        <span>Сумма</span>
        <input
          className="input !w-24 py-1.5 text-right text-xs"
          inputMode="numeric"
          placeholder="—"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onBlur={saveAmount}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <span>₽</span>
      </div>

      <select
        className="input !w-auto py-1.5 text-xs"
        value={convo.sourceId ?? convo.source?.id ?? ""}
        onChange={(e) =>
          update.mutate({ id: convo.id, sourceId: e.target.value })
        }
        title="Источник привлечения"
      >
        <option value="">— источник —</option>
        {sources.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      {convo.leadStatus === "LOST" && (
        <select
          className="input !w-auto py-1.5 text-xs"
          value={
            LOST_REASONS.includes(convo.lostReason ?? "")
              ? (convo.lostReason ?? "")
              : convo.lostReason
                ? "Другое"
                : ""
          }
          onChange={(e) =>
            update.mutate({ id: convo.id, lostReason: e.target.value })
          }
          title="Причина отказа"
        >
          <option value="">причина отказа…</option>
          {LOST_REASONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** Похоже ли значение на телефон (а не на @ник или email) */
function looksLikePhone(s: string): boolean {
  return /^\+?[\d\s\-()]{7,}$/.test(s);
}

/**
 * Контакт канала для показа: телефон приводим к единому виду «+7 (999) …»,
 * @ники и почту оставляем как есть.
 */
function handleLabel(raw?: string | null): string {
  const s = (raw ?? "").trim();
  return looksLikePhone(s) ? formatPhone(s) : s;
}

/**
 * Переименовать контакт в диалоге.
 *
 * Каналы приносят имя из профиля, а в контактах человек записан иначе. Если
 * диалог связан с клиентом — имя берётся из карточки клиента (там оно одно
 * на всю CRM), иначе задаём имя самому диалогу.
 */
function RenameButton({ convo }: { convo: Conversation }) {
  const rename = useRenameConversation();
  const linked = !!convo.client;
  return (
    <button
      type="button"
      className="shrink-0 rounded px-1 text-xs text-ink-900/30 transition-colors hover:text-brand-600"
      title={
        linked
          ? "Имя берётся из карточки клиента — переименуйте её"
          : "Переименовать контакт в этом диалоге"
      }
      disabled={rename.isPending}
      onClick={() => {
        if (linked) {
          toast(
            "Диалог назван по карточке клиента — переименуйте клиента, имя обновится здесь",
          );
          return;
        }
        const next = window.prompt(
          "Как называть этот контакт? Пусто — вернуть имя из канала.",
          convo.contactName ?? "",
        );
        if (next === null) return;
        rename.mutate({ id: convo.id, name: next });
      }}
      aria-label="Переименовать контакт"
    >
      ✎
    </button>
  );
}

/**
 * Отложить диалог: клиент просил вернуться позже.
 *
 * Без этого короткий порог уборки мёртвых диалогов опасен: «наберите в
 * сентябре» выглядит как заброшенная переписка. Отсрочка помечает диалог как
 * живую договорённость — уборка его не тронет.
 */
function SnoozeButton({ convo }: { convo: Conversation }) {
  const [open, setOpen] = useState(false);
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const snooze = useSnoozeConversation();

  const active =
    convo.snoozeUntil && new Date(convo.snoozeUntil) > new Date()
      ? convo.snoozeUntil
      : null;

  const apply = (d: Date | null) => {
    snooze.mutate(
      { id: convo.id, snoozeUntil: d, snoozeNote: note.trim() },
      {
        onSuccess: () => {
          toast(d ? `Вернёмся ${date(d.toISOString())}` : "Отсрочка снята");
          setOpen(false);
          setNote("");
          setUntil("");
        },
      },
    );
  };

  const inDays = (days: number) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + days);
    return d;
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          "rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition-colors",
          active
            ? "bg-amber-50 text-amber-700 ring-amber-200"
            : "text-ink-900/50 ring-sand-200 hover:bg-sand-50",
        )}
        title={
          active
            ? `Отложен до ${date(active)}`
            : "Отложить: клиент просил вернуться позже"
        }
        aria-expanded={open}
      >
        {active ? `⏰ до ${date(active)}` : "⏰ Отложить"}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Закрыть"
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-9 z-50 w-72 rounded-2xl bg-white p-3 text-ink-900 shadow-float ring-1 ring-sand-200">
            <p className="text-sm font-semibold">Вернуться к диалогу</p>
            <p className="mt-0.5 text-xs text-ink-900/50">
              Диалог не попадёт в уборку и напомнит о себе в срок.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[
                { label: "Через неделю", days: 7 },
                { label: "Через месяц", days: 30 },
                { label: "Через 3 месяца", days: 90 },
              ].map((q) => (
                <button
                  key={q.days}
                  type="button"
                  className="rounded-full px-2 py-1 text-xs font-medium text-ink-900/60 ring-1 ring-sand-200 transition-colors hover:bg-sand-50"
                  onClick={() => apply(inDays(q.days))}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              className="input mt-2 py-1 text-xs"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              aria-label="Дата возврата"
            />
            <input
              className="input mt-2 py-1 text-xs"
              placeholder="О чём договорились…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
            />
            <div className="mt-2 flex justify-between gap-2">
              {active ? (
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-xs"
                  onClick={() => apply(null)}
                >
                  Снять отсрочку
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                className="btn-primary px-3 py-1 text-xs"
                disabled={!until || snooze.isPending}
                onClick={() => apply(new Date(`${until}T12:00:00`))}
              >
                Отложить
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Оценка A–D с сервера — в привычную «школьную» шкалу 5…2 */
const GRADE_NUM: Record<DialogQuality["grade"], number> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
};
const GRADE_WORD: Record<DialogQuality["grade"], string> = {
  A: "Отлично",
  B: "Хорошо",
  C: "Средне",
  D: "Плохо",
};

/**
 * Автооценка качества обработки диалога.
 *
 * Оценка считается сервером по самой переписке: скорость первого ответа,
 * темп, брошенность, доведение до клиента, содержательность. Показываем её
 * прямо в диалоге, а не только в отчёте руководителя, — менеджер должен
 * видеть обратную связь в моменте, когда ещё можно исправить.
 */
function QualityBadge({ quality }: { quality: DialogQuality }) {
  const [open, setOpen] = useState(false);
  const num = GRADE_NUM[quality.grade];
  const word = GRADE_WORD[quality.grade];
  const tone =
    quality.grade === "A"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : quality.grade === "B"
        ? "bg-sky-50 text-sky-700 ring-sky-200"
        : quality.grade === "C"
          ? "bg-amber-50 text-amber-700 ring-amber-200"
          : "bg-rose-50 text-rose-700 ring-rose-200";

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition-colors ${tone}`}
        title="Автооценка обработки диалога"
        aria-expanded={open}
      >
        {num} · {word}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Закрыть"
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-9 z-50 w-80 rounded-2xl bg-white p-4 text-ink-900 shadow-float ring-1 ring-sand-200">
            <p className="text-sm font-semibold">
              Оценка диалога: {num} из 5 · {word}
            </p>
            <ul className="mt-2 space-y-1.5">
              {quality.factors.map((f) => {
                const level =
                  f.points >= f.max ? "ok" : f.points === 0 ? "fail" : "part";
                return (
                  <li key={f.key} className="text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{f.label}</span>
                      <span
                        className={
                          level === "ok"
                            ? "text-emerald-600"
                            : level === "fail"
                              ? "text-rose-600"
                              : "text-amber-600"
                        }
                      >
                        {level === "ok"
                          ? "✓ хорошо"
                          : level === "fail"
                            ? "✕ плохо"
                            : "частично"}
                      </span>
                    </div>
                    <p className="text-ink-900/45">{f.detail}</p>
                  </li>
                );
              })}
            </ul>
            {quality.hints.length > 0 && (
              <div className="mt-3 rounded-lg bg-sand-50 p-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-900/45">
                  Что улучшить
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-ink-900/70">
                  {quality.hints.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Блок привязки диалога к клиенту: плашка / поиск / создание из контакта */
function ClientLink({
  convo,
  onOpenClient,
}: {
  convo: Conversation;
  onOpenClient: (clientId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const link = useLinkConversation();
  const clients = useClients(q.trim().length >= 2 ? q : undefined);

  const matches = useMemo(
    () => (q.trim().length >= 2 ? (clients.data?.data ?? []).slice(0, 6) : []),
    [clients.data, q],
  );

  if (convo.client) {
    return (
      <span className="inline-flex shrink-0 items-center overflow-hidden rounded-lg bg-emerald-50 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
        <button
          type="button"
          onClick={() => onOpenClient(convo.client?.id ?? "")}
          className="px-3 py-1.5 transition-colors hover:bg-emerald-100"
          title="Открыть карточку клиента"
        >
          👤 {convo.client.name}
        </button>
        {/* Отвязка на случай ошибки: диалог привязали не к тому клиенту */}
        <button
          type="button"
          className="border-l border-emerald-200 px-1.5 py-1.5 text-emerald-700/60 transition-colors hover:bg-rose-50 hover:text-rose-600"
          title="Отвязать диалог от этого клиента (переписка останется)"
          onClick={async () => {
            if (
              !window.confirm(
                `Отвязать диалог от клиента «${convo.client?.name}»? Переписка сохранится, её можно будет привязать заново.`,
              )
            )
              return;
            await link.mutateAsync({ id: convo.id });
          }}
        >
          ✕
        </button>
      </span>
    );
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn-outline px-3 py-1.5 text-xs"
        title="Связать эту переписку с карточкой клиента в CRM: заказы, история, бонусы"
      >
        + Клиент в CRM
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Закрыть"
            className="fixed inset-0 z-20"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-full z-30 mt-1 w-72 rounded-xl border border-sand-200 bg-white p-3 shadow-float">
            <p className="mb-2 text-[11px] leading-snug text-ink-900/45">
              Свяжите переписку с карточкой клиента — заказы, история и бонусы
              будут в одном месте.
            </p>
            <button
              type="button"
              className="mb-2 w-full rounded-lg bg-brand-500 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-600 disabled:opacity-50"
              disabled={link.isPending}
              onClick={async () => {
                await link.mutateAsync({ id: convo.id, createClient: true });
                setOpen(false);
                toast("Клиент создан и привязан");
              }}
            >
              Завести нового из контакта
            </button>
            <input
              // biome-ignore lint/a11y/noAutofocus: поповер открыт кликом — фокус сразу в поиск
              autoFocus
              className="input mb-1 text-sm"
              placeholder="Или найти существующего…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="max-h-48 overflow-y-auto">
              {matches.map((cl) => (
                <button
                  type="button"
                  key={cl.id}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-sand-50"
                  onClick={async () => {
                    await link.mutateAsync({ id: convo.id, clientId: cl.id });
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{cl.name}</span>
                  <span className="shrink-0 text-xs text-ink-900/40">
                    {cl.phone ? formatPhone(cl.phone) : ""}
                  </span>
                </button>
              ))}
              {q.trim().length >= 2 &&
                !clients.isFetching &&
                !matches.length && (
                  <p className="px-2 py-2 text-xs text-ink-900/40">
                    Не найдено
                  </p>
                )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
