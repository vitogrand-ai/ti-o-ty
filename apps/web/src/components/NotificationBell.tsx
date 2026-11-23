/**
 * Колокольчик уведомлений (паттерн из VIVA RENT): просроченные и сегодняшние
 * готовности заказов, задачи с наступившим сроком, долги, непрочитанные
 * диалоги. Действия прямо из панели: открыть заказ, позвонить, «Выполнено»,
 * «Отложить на завтра».
 */
import { useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { dateShort, money } from "../lib/format";
import { useNotifications, useUpdateTask } from "../lib/queries";
import type { NotifReady, NotifTask } from "../lib/types";

let previousUnread: number | undefined;

export function NotificationBell({ light = false }: { light?: boolean }) {
  const [open, setOpen] = useState(false);
  const data = useNotifications().data;
  const navigate = useNavigate();
  const updateTask = useUpdateTask();
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!data) return;
    const count = data.unreadDialogs;
    if (
      previousUnread !== undefined &&
      count > previousUnread &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      localStorage.getItem("tiotu-message-alerts") === "on"
    ) {
      new Notification("Ти-О-Ту: сообщение клиента", {
        body: "Откройте «Диалоги», чтобы ответить клиенту.",
        tag: "tiotu-inbox",
      });
    }
    previousUnread = count;
  }, [data?.unreadDialogs]);

  // Esc и клик мимо панели закрывают её
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const urgent =
    (data?.readyOverdue.length ?? 0) +
    (data?.tasks.filter((t) => t.overdue).length ?? 0);
  const total =
    (data?.readyOverdue.length ?? 0) +
    (data?.readyToday.length ?? 0) +
    (data?.tasks.length ?? 0) +
    (data?.debts.length ?? 0) +
    (data?.unreadDialogs ?? 0);

  const openDeal = (id: string) => {
    setOpen(false);
    navigate({ to: "/deals", search: { open: id } });
  };

  const tomorrow = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    return d.toISOString();
  };

  return (
    <div className="relative">
      <button
        type="button"
        title="Уведомления"
        aria-label="Уведомления"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          "relative grid h-8 w-8 place-items-center rounded-lg transition-colors",
          light
            ? "text-ink-900 hover:bg-sand-200"
            : "text-white/60 hover:bg-white/10 hover:text-white",
        )}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {total > 0 && (
          <span
            className={clsx(
              "absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold text-white",
              urgent > 0 ? "bg-rose-500" : "bg-brand-500",
            )}
          >
            {total}
          </span>
        )}
      </button>

      {/* Панель раскрывается вправо-вниз: кнопка стоит в узком сайдбаре,
          по правому краю панель ушла бы за экран */}
      {open && (
        <div
          ref={panelRef}
          className="fixed left-4 top-16 z-50 max-h-[80vh] w-96 max-w-[92vw] overflow-y-auto rounded-2xl bg-white p-4 text-ink-900 shadow-float lg:absolute lg:left-0 lg:top-11"
        >
          {typeof Notification !== "undefined" &&
            Notification.permission !== "denied" && (
              <button
                type="button"
                className="btn-outline mb-3"
                onClick={async () => {
                  const p = await Notification.requestPermission();
                  if (p === "granted")
                    localStorage.setItem("tiotu-message-alerts", "on");
                }}
              >
                Включить уведомления браузера
              </button>
            )}
          <h3 className="mb-3 font-display text-lg font-semibold">
            Требует внимания
          </h3>

          {total === 0 && (data?.unreadDialogs ?? 0) === 0 && (
            <p className="py-4 text-center text-sm text-ink-900/40">
              Всё под контролем 🎉
            </p>
          )}

          {(data?.readyOverdue.length ?? 0) > 0 && (
            <Section title="Просрочена готовность" tone="rose">
              {data?.readyOverdue.map((r) => (
                <ReadyRow key={r.id} r={r} onOpen={openDeal} />
              ))}
            </Section>
          )}

          {(data?.readyToday.length ?? 0) > 0 && (
            <Section title="Готовность сегодня" tone="amber">
              {data?.readyToday.map((r) => (
                <ReadyRow key={r.id} r={r} onOpen={openDeal} />
              ))}
            </Section>
          )}

          {(data?.tasks.length ?? 0) > 0 && (
            <Section title="Задачи" tone="brand">
              {data?.tasks.map((t: NotifTask) => (
                <div
                  key={t.id}
                  className="rounded-lg px-2 py-1.5 hover:bg-sand-50"
                >
                  <p className="text-sm">
                    <span
                      className={t.overdue ? "font-medium text-rose-600" : ""}
                    >
                      {t.title}
                    </span>
                  </p>
                  <p className="text-xs text-ink-900/40">
                    {t.client?.name ?? ""}
                    {t.dueDate ? ` · до ${dateShort(t.dueDate)}` : ""}
                  </p>
                  <div className="mt-1 flex gap-2">
                    <button
                      type="button"
                      className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                      onClick={() =>
                        updateTask.mutate({ id: t.id, data: { done: true } })
                      }
                    >
                      ✓ Выполнено
                    </button>
                    <button
                      type="button"
                      className="rounded-md bg-sand-100 px-2 py-0.5 text-xs font-medium text-ink-900/60 hover:bg-sand-200"
                      onClick={() =>
                        updateTask.mutate({
                          id: t.id,
                          data: { dueDate: tomorrow() },
                        })
                      }
                    >
                      Отложить на завтра
                    </button>
                    {t.deal && (
                      <button
                        type="button"
                        className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-600 hover:bg-brand-100"
                        onClick={() => t.deal && openDeal(t.deal.id)}
                      >
                        №{t.deal.number}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </Section>
          )}

          {(data?.debts.length ?? 0) > 0 && (
            <Section title="Долги по выданным" tone="amber">
              {data?.debts.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => openDeal(d.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-sand-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm">
                      №{d.number} · {d.client?.name ?? d.title}
                    </span>
                    {d.client?.phone && (
                      <a
                        href={`tel:${d.client.phone.replace(/[^\d+]/g, "")}`}
                        className="text-xs text-brand-600 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {d.client.phone}
                      </a>
                    )}
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-rose-600">
                    {money(d.remaining)}
                  </span>
                </button>
              ))}
            </Section>
          )}

          {(data?.unreadDialogs ?? 0) > 0 && (
            <button
              type="button"
              className="mt-2 w-full rounded-xl border border-sand-200 px-3 py-2 text-left text-sm transition-colors hover:bg-sand-50"
              onClick={() => {
                setOpen(false);
                navigate({ to: "/inbox" });
              }}
            >
              💬 Непрочитанных сообщений: {data?.unreadDialogs} — открыть
              «Диалоги»
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  tone,
  children,
}: {
  title: string;
  tone: "rose" | "amber" | "brand";
  children: React.ReactNode;
}) {
  return (
    <div className="mb-3">
      <p
        className={clsx(
          "mb-1 text-xs font-semibold uppercase tracking-wide",
          tone === "rose"
            ? "text-rose-600"
            : tone === "amber"
              ? "text-accent-600"
              : "text-brand-600",
        )}
      >
        {title}
      </p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function ReadyRow({
  r,
  onOpen,
}: {
  r: NotifReady;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(r.id)}
      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-sand-50"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm">
          №{r.number} · {r.itemName || r.title}
        </span>
        <span className="block text-xs text-ink-900/40">
          {r.client?.name ?? ""} · {r.stage}
        </span>
      </span>
      <span
        className={clsx(
          "shrink-0 text-xs font-medium",
          r.overdue ? "text-rose-600" : "text-ink-900/50",
        )}
      >
        {r.readyAt ? `к ${dateShort(r.readyAt)}` : ""}
      </span>
    </button>
  );
}
