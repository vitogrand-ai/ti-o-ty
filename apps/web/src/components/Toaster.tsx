import { useToasts, dismissToast } from "../lib/toast";

/** Контейнер всплывающих уведомлений (внизу по центру). Клик по тосту — закрыть. */
export function Toaster() {
  const toasts = useToasts();
  if (!toasts.length) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismissToast(t.id)}
          className={
            "animate-fade-up pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-left text-sm font-medium text-white shadow-float " +
            (t.kind === "error" ? "bg-rose-600" : "bg-ink-900")
          }
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}
