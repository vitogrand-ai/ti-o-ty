import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";

// Селектор интерактивных элементов для фокус-ловушки (без скрытых полей).
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Стек открытых окон. Обработчик Escape и фокус-ловушка висят на document,
 * поэтому без стека окно поверх окна (новый клиент из сделки) закрывалось бы
 * вместе с нижним — и менеджер терял бы набранную карточку. Клавиши слушает
 * только верхнее окно, блокировку прокрутки снимает последнее закрытое.
 */
const modalStack: symbol[] = [];

export function Modal({
  open,
  onClose,
  title,
  children,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** wide — для карточки заказа: она должна помещаться в экран без прокрутки */
  size?: "md" | "lg" | "xl" | "wide";
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // onClose держим в ref, чтобы эффект не перезапускался на каждый рендер
  // (иначе фокус «прыгал» бы в начало модалки при вводе).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    // Запоминаем, что было в фокусе, чтобы вернуть туда после закрытия.
    const prevActive = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;

    // Встаём на вершину стека: клавиши обрабатывает только верхнее окно.
    const id = Symbol("modal");
    modalStack.push(id);
    const isTop = () => modalStack[modalStack.length - 1] === id;

    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      // Фокус-ловушка: Tab не выпускает фокус за пределы модалки.
      if (e.key === "Tab" && panel) {
        const items = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE),
        ).filter((el) => el.offsetParent !== null);
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    // Переносим фокус внутрь: первый интерактивный элемент или сама панель.
    const firstFocusable = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (firstFocusable ?? panel)?.focus();

    return () => {
      document.removeEventListener("keydown", onKey);
      const at = modalStack.indexOf(id);
      if (at !== -1) modalStack.splice(at, 1);
      // Прокрутку страницы отпускает только последнее закрытое окно —
      // иначе нижнее окно осталось бы без блокировки фона.
      if (modalStack.length === 0) document.body.style.overflow = "";
      // Возвращаем фокус на элемент-триггер.
      prevActive?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const width =
    size === "wide"
      ? "max-w-6xl"
      : size === "xl"
        ? "max-w-3xl"
        : size === "lg"
          ? "max-w-2xl"
          : "max-w-lg";

  /*
    Рисуем окно порталом в body, а не там, где его объявили. Причина не в
    красоте: окно сплошь и рядом открывают ИЗ формы (новый клиент из сделки),
    и тогда в разметке получалась форма внутри формы — невалидный HTML, из-за
    которого браузер отправлял внешнюю форму сам и перезагружал страницу. Плюс
    вложенное окно оказывалось внутри прокручиваемой панели нижнего и могло не
    показаться вовсе. В портале этих двух проблем нет, а события React
    по-прежнему всплывают по дереву — глушилка submit ниже продолжает работать.
  */
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-6">
      <div
        className="fixed inset-0 bg-ink-950/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={clsx(
          "relative my-0 flex max-h-[100dvh] min-w-0 w-full sm:my-4 sm:max-h-[calc(100dvh-2rem)] flex-col rounded-2xl bg-white shadow-float animate-fade-up focus:outline-none",
          width,
        )}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-sand-200 px-6 py-4">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-ink-900/40 transition-colors hover:bg-sand-100 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>
        {/*
          В разметке окно уехало в body, но в дереве React оно осталось там,
          где его отрисовали, — и submit из него всплывает до внешней формы,
          «выкидывая» менеджера из карточки. Гасим всплытие на границе окна.
        */}
        <div
          className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-5"
          onSubmit={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Удалить",
  onConfirm,
  onCancel,
  loading,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} size="md">
      <p className="text-ink-900/70">{message}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Отмена
        </button>
        <button
          type="button"
          className="btn bg-rose-600 text-white hover:bg-rose-700"
          onClick={onConfirm}
          disabled={loading}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
