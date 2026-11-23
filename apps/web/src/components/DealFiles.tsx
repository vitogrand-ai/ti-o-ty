/**
 * Файлы заказа: фото изделия, разделённые на «до» и «после», и прочие
 * документы. Фото можно привязать к конкретному изделию из состава заказа.
 * Используется и в карточке сделки, и во вкладке «Фото» формы заказа.
 */
import { useEffect, useRef, useState } from "react";
import {
  openDealAttachment,
  useAttachmentBlob,
  useDeleteDealAttachment,
  useUpdateDealAttachment,
  useUploadDealAttachment,
  useSendOrderCard,
} from "../lib/queries";
import { toast } from "../lib/toast";
import type { Attachment } from "../lib/types";
import { dealItemLabel, dealItemLabels } from "../lib/workshopDots";

/** Тип фото изделия: «до» приёмки или «после» работы */
export type PhotoKind = "BEFORE" | "AFTER";

/**
 * Подписи изделий заказа живут в lib/workshopDots — их же использует
 * светофор в воронке; здесь реэкспорт, чтобы не править все места вызова.
 */
export { dealItemLabel, dealItemLabels };

function fileIcon(mime: string): string {
  if (mime.startsWith("image/")) return "🖼";
  if (mime === "application/pdf") return "📄";
  return "📎";
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

/** Селект привязки фото к изделию: пункты — изделия заказа */
function ItemSelect({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  return (
    <select
      className="input h-8 max-w-44 px-2 py-0 text-xs"
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">— изделие —</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      {/* Фото могло быть привязано к изделию, которого уже нет в заказе */}
      {value && !options.includes(value) && (
        <option value={value}>{value}</option>
      )}
    </select>
  );
}

/**
 * Миниатюра фото: blob грузится с авторизацией, поэтому обычный src не
 * подходит. Клик открывает оригинал; управление — по hover/фокусу.
 */
function PhotoThumb({
  a,
  itemLabels,
  onItemChange,
  onDelete,
  scope = "deals",
}: {
  a: Attachment;
  itemLabels: string[];
  onItemChange: (v: string | null) => void;
  onDelete: () => void;
  scope?: "deals" | "workshop";
}) {
  const { data: blob } = useAttachmentBlob(
    a.id,
    scope,
    !a.mime.startsWith("video/"),
  );
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  const withSelect = itemLabels.length > 0 || !!a.itemLabel;

  return (
    <div className="group/thumb relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-sand-200 bg-sand-100">
      <button
        type="button"
        className="block h-full w-full"
        title={`${a.name} · ${formatSize(a.size)} — открыть`}
        onClick={() =>
          void openDealAttachment(a.id, false, scope).catch((e) =>
            toast(
              e instanceof Error ? e.message : "Не удалось открыть файл",
              "error",
            ),
          )
        }
      >
        {url ? (
          a.mime.startsWith("video/") ? (
            <video
              src={url}
              muted
              playsInline
              preload="metadata"
              className="h-full w-full object-cover"
              aria-label={a.name}
            />
          ) : (
            <img
              src={url}
              alt={a.name}
              className="h-full w-full object-cover transition-transform duration-200 ease-out group-hover/thumb:scale-105"
            />
          )
        ) : (
          <span
            className="flex h-full w-full items-center justify-center text-xl opacity-40"
            aria-hidden="true"
          >
            {a.mime.startsWith("video/") ? "Видео" : "Фото"}
          </span>
        )}
      </button>
      {/* Управление поверх фото — видно при наведении или фокусе */}
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between opacity-100 transition-opacity sm:opacity-0 duration-150 ease-out group-focus-within/thumb:opacity-100 group-hover/thumb:opacity-100">
        <div className="flex justify-between p-1">
          <button
            type="button"
            aria-label={`Скачать фото ${a.name}`}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-lg bg-ink-900/60 text-xs text-white hover:bg-ink-900/80"
            onClick={() => openDealAttachment(a.id, true)}
          >
            ⬇
          </button>
          <button
            type="button"
            aria-label={`Удалить фото ${a.name}`}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-lg bg-ink-900/60 text-xs text-white hover:bg-rose-600"
            onClick={onDelete}
          >
            ✕
          </button>
        </div>
        {withSelect && (
          <select
            className="pointer-events-auto m-1 h-6 rounded-lg border-0 bg-ink-900/60 px-1 text-[10px] text-white"
            aria-label={`Изделие для фото ${a.name}`}
            value={a.itemLabel ?? ""}
            onChange={(e) => onItemChange(e.target.value || null)}
          >
            <option value="">— изделие —</option>
            {itemLabels.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
            {a.itemLabel && !itemLabels.includes(a.itemLabel) && (
              <option value={a.itemLabel}>{a.itemLabel}</option>
            )}
          </select>
        )}
      </div>
    </div>
  );
}

/**
 * Лента фото только на просмотр — для «Светофора» и раздела «Цех», где вещь
 * нужно увидеть, а не перекладывать между изделиями.
 */
export function PhotoStrip({
  title,
  attachments,
  scope = "deals",
}: {
  title: string;
  attachments: { id: string; name: string; mime: string }[];
  scope?: "deals" | "workshop";
}) {
  const images = attachments.filter(
    (a) => a.mime.startsWith("image/") || a.mime.startsWith("video/"),
  );
  return (
    <div className="rounded-xl border border-sand-200 bg-white/60 p-2">
      <p className="mb-1.5 text-xs font-semibold text-ink-900/55">{title}</p>
      {images.length === 0 ? (
        <p className="text-xs text-ink-900/35">Фото нет</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {images.map((a) => (
            <StripThumb key={a.id} a={a} scope={scope} />
          ))}
        </div>
      )}
    </div>
  );
}

function StripThumb({
  a,
  scope,
}: {
  a: { id: string; name: string; mime: string };
  scope: "deals" | "workshop";
}) {
  const { data: blob } = useAttachmentBlob(
    a.id,
    scope,
    !a.mime.startsWith("video/"),
  );
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  return (
    <button
      type="button"
      title={`${a.name} — открыть`}
      className="h-16 w-16 overflow-hidden rounded-lg border border-sand-200 bg-sand-100 transition-transform hover:scale-105"
      onClick={() =>
        void openDealAttachment(a.id, false, scope).catch((e) =>
          toast(
            e instanceof Error ? e.message : "Не удалось открыть файл",
            "error",
          ),
        )
      }
    >
      {a.mime.startsWith("video/") ? (
        <span className="text-xs">Видео</span>
      ) : (
        url && (
          <img src={url} alt={a.name} className="h-full w-full object-cover" />
        )
      )}
    </button>
  );
}

export function DealFiles({
  dealId,
  attachments,
  title = "Файлы",
  itemLabels = [],
}: {
  dealId: string;
  attachments: Attachment[];
  title?: string;
  /** Изделия заказа — для привязки фото; пусто — привязка скрыта */
  itemLabels?: string[];
}) {
  const upload = useUploadDealAttachment();
  const sendCard = useSendOrderCard();
  const update = useUpdateDealAttachment();
  const remove = useDeleteDealAttachment();
  const inputRef = useRef<HTMLInputElement>(null);
  // Куда пойдёт следующая загрузка: секция фото (и изделие) или прочие файлы
  const targetRef = useRef<{ kind: PhotoKind | null; itemLabel: string }>({
    kind: null,
    itemLabel: "",
  });

  const pick = (kind: PhotoKind | null, itemLabel = "") => {
    targetRef.current = { kind, itemLabel };
    inputRef.current?.click();
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const { kind, itemLabel } = targetRef.current;
    for (const file of files) {
      await upload.mutateAsync({
        dealId,
        file,
        kind: kind ?? undefined,
        itemLabel: kind ? itemLabel || undefined : undefined,
      });
    }
    toast(
      files.length > 1 ? `Загружено файлов: ${files.length}` : "Файл загружен",
    );
    if (inputRef.current) inputRef.current.value = "";
  };

  const row = (a: Attachment, withItem: boolean) => (
    <div
      key={a.id}
      className="group flex items-center gap-2 rounded-xl border border-sand-200 px-3 py-2 text-sm"
    >
      <span aria-hidden="true">{fileIcon(a.mime)}</span>
      <button
        type="button"
        className="min-w-0 flex-1 truncate text-left hover:text-brand-600 hover:underline"
        title="Открыть"
        onClick={() =>
          void openDealAttachment(a.id, false, "deals").catch((e) =>
            toast(
              e instanceof Error ? e.message : "Не удалось открыть файл",
              "error",
            ),
          )
        }
      >
        {a.name}
      </button>
      {/* Привязка к изделию — можно поменять в любой момент */}
      {withItem && (itemLabels.length > 0 || a.itemLabel) && (
        <ItemSelect
          ariaLabel={`Изделие для фото ${a.name}`}
          value={a.itemLabel ?? ""}
          options={itemLabels}
          onChange={(v) => update.mutate({ attId: a.id, itemLabel: v || null })}
        />
      )}
      <span className="shrink-0 text-xs text-ink-900/35">
        {formatSize(a.size)}
      </span>
      <button
        type="button"
        className="shrink-0 text-xs text-brand-600 hover:underline"
        onClick={() => openDealAttachment(a.id, true)}
      >
        Скачать
      </button>
      <button
        type="button"
        aria-label={`Удалить файл ${a.name}`}
        className="shrink-0 text-ink-900/30 opacity-100 transition-opacity sm:opacity-0 hover:text-rose-600 group-hover:opacity-100"
        onClick={() => remove.mutate(a.id)}
      >
        ✕
      </button>
    </div>
  );

  /**
   * Секция «до»/«после». Строки — по количеству изделий заказа: у каждой вещи
   * своя полка с фото и своя кнопка «+ Фото / видео», чтобы не выбирать изделие
   * отдельным селектом. Фото без привязки (и загруженные раньше) показываем
   * отдельной строкой; привязку можно поменять прямо на миниатюре.
   */
  const photoSection = (kind: PhotoKind, label: string) => {
    const list = attachments.filter((a) => a.kind === kind);
    // Картинки — миниатюрами, не-картинки (например, PDF) — прежними строками
    const images = list.filter(
      (a) => a.mime.startsWith("image/") || a.mime.startsWith("video/"),
    );
    const rest = list.filter(
      (a) => !(a.mime.startsWith("image/") || a.mime.startsWith("video/")),
    );

    const byItem = new Map<string, Attachment[]>();
    for (const a of images) {
      const key = a.itemLabel ?? "";
      const arr = byItem.get(key);
      if (arr) arr.push(a);
      else byItem.set(key, [a]);
    }
    // Изделия заказа + изделия, которых в заказе уже нет, + «без привязки»
    const extra = [...byItem.keys()].filter(
      (k) => k !== "" && !itemLabels.includes(k),
    );
    const rows = [...itemLabels, ...extra];
    if (byItem.has("") || rows.length === 0) rows.push("");

    return (
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-ink-900/70">{label}</span>
          {rows.length > 1 && (
            <button
              type="button"
              className="btn-ghost py-1 text-sm"
              disabled={upload.isPending}
              onClick={() => pick(kind)}
            >
              + Фото / видео
            </button>
          )}
        </div>

        <div className="space-y-2">
          {rows.map((item) => {
            const arr = byItem.get(item) ?? [];
            return (
              <div
                key={item || "__none__"}
                className="rounded-xl border border-sand-200 bg-sand-50/40 px-3 py-2"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  {/* Цвет светофора здесь не показываем: он живёт в панели
                      «Светофор» и в карточке воронки (доработка 8, п. 4) */}
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 truncate text-xs text-ink-900/55">
                      {item || "Без привязки к изделию"}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="shrink-0 text-xs font-semibold text-brand-600 transition-colors hover:text-brand-700"
                    disabled={upload.isPending}
                    onClick={() => pick(kind, item)}
                  >
                    + Фото / видео
                  </button>
                </div>
                {arr.length === 0 ? (
                  <p className="text-xs text-ink-900/35">
                    {kind === "BEFORE"
                      ? "Фото при приёмке не добавлены"
                      : "Фото результата не добавлены"}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {arr.map((a) => (
                      <div key={a.id}>
                        <PhotoThumb
                          a={a}
                          itemLabels={itemLabels}
                          onItemChange={(v) =>
                            update.mutate({ attId: a.id, itemLabel: v })
                          }
                          onDelete={() => remove.mutate(a.id)}
                        />
                        <button
                          type="button"
                          className="mt-1 max-w-24 text-xs text-brand-700 underline"
                          disabled={
                            update.isPending || a.mime.startsWith("video/")
                          }
                          title={
                            a.mime.startsWith("video/")
                              ? "В публичной карточке доступны только фото"
                              : undefined
                          }
                          onClick={() =>
                            update.mutate({
                              attId: a.id,
                              publicVisible: !a.publicVisible,
                            })
                          }
                        >
                          {a.publicVisible
                            ? "✓ Видно клиенту"
                            : "Показать клиенту"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {rest.length > 0 && (
            <div className="space-y-1">{rest.map((a) => row(a, true))}</div>
          )}
        </div>
      </div>
    );
  };

  // Прочие файлы: документы и фото, загруженные до разделения на «до/после»
  const others = attachments.filter(
    (a) => a.kind !== "BEFORE" && a.kind !== "AFTER",
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="label mb-0">{title}</span>
        <button
          type="button"
          className="btn-outline text-xs"
          disabled={
            sendCard.isPending ||
            !attachments.some((a) => a.kind === "BEFORE" || a.kind === "AFTER")
          }
          onClick={() =>
            sendCard.mutate(dealId, {
              onSuccess: (r) =>
                toast(r.skipped ?? "Карточка отправлена: файлов " + r.sent),
              onError: () =>
                toast(
                  "Не удалось отправить карточку. Проверьте настройки Telegram.",
                  "error",
                ),
            })
          }
        >
          {sendCard.isPending ? "Отправляем…" : "Карточка в Telegram"}
        </button>
        {upload.isPending && (
          <span className="text-xs text-ink-900/40">Загрузка…</span>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*,application/pdf"
        className="hidden"
        aria-label="Файлы заказа"
        onChange={(e) => onFiles(e.target.files)}
      />
      {photoSection("BEFORE", "Фото «до»")}
      {photoSection("AFTER", "Фото «после»")}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm font-semibold text-ink-900/70">
            Другие файлы
          </span>
          <button
            type="button"
            className="btn-ghost py-1 text-sm"
            disabled={upload.isPending}
            onClick={() => pick(null)}
          >
            + Загрузить
          </button>
        </div>
        {others.length === 0 ? (
          <p className="rounded-xl bg-sand-100 px-4 py-2.5 text-sm text-ink-900/50">
            Документы по заказу: договор, квитанция и т.п.
          </p>
        ) : (
          <div className="space-y-1">{others.map((a) => row(a, false))}</div>
        )}
      </div>
    </div>
  );
}
