import { StaffAlerts } from "./Revision9";
import {
  FEATURE_DEFAULTS,
  ROLE_LABELS,
  canAccess,
  featureEnabled,
} from "@crmbase/shared";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import clsx from "clsx";
import { type ReactNode, useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { usePwa } from "../lib/pwa";
import { useInboxUnread } from "../lib/queries";
import { useFeatures } from "../lib/queries7";
import { GlobalSearch } from "./GlobalSearch";
import { NotificationBell } from "./NotificationBell";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  section: string; // ключ доступа из ROLE_ACCESS
}

// Порядок — по эскизу заказчика (data/доработка 1/CRM и воронка.jpg)
const NAV: NavItem[] = [
  { to: "/", label: "Дашборд", icon: <IconGrid />, section: "dashboard" },
  { to: "/funnel", label: "Воронка", icon: <IconFunnel />, section: "funnel" },
  {
    to: "/planner",
    label: "Планировщик",
    icon: <IconCalendar />,
    section: "planner",
  },
  { to: "/deals", label: "Сделки", icon: <IconDoc />, section: "deals" },
  { to: "/inbox", label: "Диалоги", icon: <IconChat />, section: "inbox" },
  { to: "/clients", label: "Клиенты", icon: <IconUsers />, section: "clients" },
  { to: "/tasks", label: "Задачи", icon: <IconCheck />, section: "tasks" },
  { to: "/products", label: "Каталог", icon: <IconBox />, section: "products" },
  // «Цех» со «Светофором» — единственный раздел мастеров (доработка 6, п. 15)
  {
    to: "/workshop",
    label: "Цех",
    icon: <IconWrench />,
    section: "workshop",
  },
  {
    to: "/users",
    label: "Сотрудники",
    icon: <IconShield />,
    section: "users",
  },
  {
    to: "/partners",
    label: "Партнёры",
    icon: <IconHandshake />,
    section: "partners",
  },
  // Отчёты и маркетинг живут вкладками внутри «Финансов» (доработка 6, п. 9).
  // Отдельный пункт остаётся только для ролей без доступа к деньгам.
  {
    to: "/finance",
    label: "Финансы",
    icon: <IconWallet />,
    section: "finance",
  },
  { to: "/reports", label: "Отчёты", icon: <IconChart />, section: "reports" },
  // ─── Доработка 7. Появляются, только когда включён их модуль ───
  {
    to: "/delivery",
    label: "Доставка",
    icon: <IconTruck />,
    section: "delivery",
  },
  {
    to: "/materials",
    label: "Склад",
    icon: <IconFlask />,
    section: "materials",
  },
  {
    to: "/complaints",
    label: "Жалобы",
    icon: <IconAlert />,
    section: "complaints",
  },
  {
    to: "/payroll",
    label: "Зарплата",
    icon: <IconCoins />,
    section: "payroll",
  },
  {
    to: "/settings",
    label: "Настройки",
    icon: <IconGear />,
    section: "settings",
  },
  { to: "/help", label: "Справка", icon: <IconDoc />, section: "help" },
  { to: "/it-tickets", label: "Заявки в IT", icon: <IconWrench />, section: "itTickets" },
  { to: "/albums", label: "Альбомы", icon: <IconBox />, section: "albums" },
  { to: "/audit", label: "Журнал", icon: <IconHistory />, section: "audit" },
];

export function Layout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { user, logout } = useAuth();
  const initials = (user?.name ?? "")
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  // Модули доработки 7: раздел показываем, только если владелец включил его
  // в «Настройки → Модули». Роль решает, кому раздел доступен, флаг — есть ли
  // он вообще. Разделы вне доработки 7 флагом не ограничены.
  const features = useFeatures().data ?? FEATURE_DEFAULTS;
  // Установка CRM как приложения — подключается и снимается по своему флагу
  usePwa();
  const nav = NAV.filter(
    (i) =>
      canAccess(i.section, user?.role) &&
      featureEnabled(i.section, features) &&
      // Кому открыты «Финансы», тот видит отчёты их вкладкой — второй пункт
      // меню на то же место только путал бы
      !(i.to === "/reports" && canAccess("finance", user?.role)),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  // Мастерам цеха «Диалоги» и уведомления недоступны — не дёргаем их API
  const hasInbox = canAccess("inbox", user?.role);
  const inboxUnread = useInboxUnread(hasInbox).data?.unread ?? 0;

  // Глобальный поиск по Ctrl+K / Cmd+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-screen">
      {/* Сайдбар */}
      {/* z-30 — чтобы выпадающая панель уведомлений ложилась поверх контента */}
      <aside className="sticky top-0 z-30 hidden h-dvh w-64 shrink-0 flex-col bg-ink-900 px-4 py-6 text-white/80 lg:flex">
        <div className="mb-8 flex items-center justify-between gap-2 px-2">
          <Link to="/" className="flex items-center gap-3">
            {/* Фирменный знак TiO₂ на светлой подложке — на тёмном сайдбаре
                логотип нарисован тёмно-серым и без неё теряется */}
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-white shadow-brand">
              <img
                src="/logo-mark.png"
                alt=""
                className="h-7 w-7 object-contain"
              />
            </div>
            <div className="leading-tight">
              <div className="font-display text-lg font-bold tracking-tightest text-white">
                Ти-О-Ту
              </div>
              <div className="text-xs text-white/40">химчистка · ремонт</div>
            </div>
          </Link>
          <div className="flex items-center gap-1">
            <StaffAlerts />
            {hasInbox && <NotificationBell />}
            {hasInbox && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                aria-label="Поиск"
                title="Поиск (Ctrl+K)"
              >
                <IconSearch />
              </button>
            )}
          </div>
        </div>

        <nav className="sidebar-nav flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" aria-label="Основное меню">
          {nav.map((item) => {
            const active =
              item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={clsx(
                  "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-[background-color,color,transform] duration-200",
                  active
                    ? "bg-brand-500/15 text-white"
                    : "text-white/55 hover:bg-white/5 hover:text-white",
                )}
              >
                <span
                  className={clsx(
                    "transition-colors",
                    active
                      ? "text-accent-400"
                      : "text-white/40 group-hover:text-white/70",
                  )}
                >
                  {item.icon}
                </span>
                {item.label}
                {item.to === "/inbox" && inboxUnread > 0 && (
                  <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold text-white">
                    {inboxUnread}
                  </span>
                )}
                {active && !(item.to === "/inbox" && inboxUnread > 0) && (
                  <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent-400" />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="mt-4 rounded-xl bg-white/5 p-3">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-500/20 text-sm font-semibold text-brand-300">
              {initials || "?"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white/90">
                {user?.name}
              </p>
              <p className="text-xs text-white/40">
                {user ? ROLE_LABELS[user.role] : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="mt-3 w-full rounded-lg bg-white/5 py-2 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            Выйти
          </button>
        </div>
      </aside>

      {/* Контент */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Мобильная навигация */}
        <header className="sticky top-0 z-30 flex items-center gap-2 overflow-x-auto border-b border-sand-200 bg-sand-50/80 px-4 py-3 backdrop-blur lg:hidden">
          <StaffAlerts />
          {hasInbox && <NotificationBell light />}
          {nav.map((item) => {
            const active =
              item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={clsx(
                  "relative whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium",
                  active ? "bg-brand-500 text-white" : "text-ink-900/60",
                )}
              >
                {item.label}
                {item.to === "/inbox" && inboxUnread > 0 && (
                  <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-brand-500 px-1 text-[10px] font-semibold text-white ring-2 ring-sand-50">
                    {inboxUnread}
                  </span>
                )}
              </Link>
            );
          })}
        </header>

        {/* Воронке нужна вся ширина экрана — kanban-доска, остальным страницам
            комфортнее с ограничением ширины */}
        <main
          className={clsx(
            "mx-auto w-full flex-1 px-4 py-7 sm:px-6 lg:px-10",
            pathname.startsWith("/funnel") ? "max-w-none" : "max-w-[1760px]",
          )}
        >
          <Outlet />
        </main>
      </div>

      {hasInbox && (
        <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      )}
    </div>
  );
}

// ───────── Иконки (inline SVG, без зависимостей) ─────────
function base(path: ReactNode) {
  return (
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
      {path}
    </svg>
  );
}
function IconGrid() {
  return base(
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>,
  );
}
function IconDoc() {
  return base(
    <>
      <path d="M14 3v4a1 1 0 0 0 1 1h4" />
      <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" />
      <path d="M9 13h6M9 17h4" />
    </>,
  );
}
function IconBox() {
  return base(
    <>
      <path d="M21 8 12 3 3 8l9 5 9-5Z" />
      <path d="M3 8v8l9 5 9-5V8" />
      <path d="M12 13v8" />
    </>,
  );
}
function IconUsers() {
  return base(
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16 5a3.5 3.5 0 0 1 0 7M22 20a6 6 0 0 0-4-5.6" />
    </>,
  );
}
function IconChart() {
  return base(
    <>
      <path d="M3 3v18h18" />
      <path d="M7 14l3-4 3 3 4-6" />
    </>,
  );
}
function IconShield() {
  return base(
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z" />
      <path d="M9.5 12l1.8 1.8 3.2-3.6" />
    </>,
  );
}
function IconHistory() {
  return base(
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 4v4h4M12 7v5l3 2" />
    </>,
  );
}
function IconFunnel() {
  return base(<path d="M3 4h18l-7 8v6l-4 2v-8L3 4Z" />);
}
function IconCalendar() {
  return base(
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
      <path d="M8 15h3" />
    </>,
  );
}
function IconHandshake() {
  return base(
    <>
      <path d="M11 17 9.5 15.5" />
      <path d="m13 15 1.5 1.5" />
      <path d="M2 12.5 6 8.5l4 1 2-2 2 2 4-1 4 4" />
      <path d="M6 8.5 2 12.5l3.5 3.5a2 2 0 0 0 2.8 0L12 12.5l3.7 3.5a2 2 0 0 0 2.8 0L22 12.5" />
    </>,
  );
}
function IconWallet() {
  return base(
    <>
      <path d="M19 7H5a2 2 0 0 1-2-2 2 2 0 0 1 2-2h12v4" />
      <path d="M3 5v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2" />
      <path d="M16 13.5h.01" />
    </>,
  );
}
function IconSearch() {
  return base(
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>,
  );
}
function IconChat() {
  return base(
    <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 9 9 0 0 1-3.9-.9L3 21l1.9-5.6a8.38 8.38 0 0 1-.9-3.9A8.5 8.5 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5Z" />,
  );
}
function IconCheck() {
  return base(
    <>
      <path d="M9 11l3 3 8-8" />
      <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
    </>,
  );
}
function IconWrench() {
  return base(
    <>
      <path d="M14.7 6.3a4 4 0 0 0 5 5l-8.4 8.4a2.4 2.4 0 0 1-3.4-3.4l6.8-10Z" />
      <path d="M14.7 6.3 17 4l3 3-2.3 2.3" />
    </>,
  );
}
function IconGear() {
  return base(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
    </>,
  );
}

// ─── Иконки разделов доработки 7 ───

function IconTruck() {
  return base(
    <>
      <path d="M3 7h11v9H3z" />
      <path d="M14 10h4l3 3v3h-7" />
      <circle cx="7.5" cy="18" r="1.6" />
      <circle cx="17.5" cy="18" r="1.6" />
    </>,
  );
}

function IconFlask() {
  return base(
    <>
      <path d="M10 3h4" />
      <path d="M10.5 3v6L5 18a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5.5-9V3" />
      <path d="M7.5 14h9" />
    </>,
  );
}

function IconAlert() {
  return base(
    <>
      <path d="M12 4 3 19h18L12 4z" />
      <path d="M12 10v4" />
      <path d="M12 17h.01" />
    </>,
  );
}

function IconCoins() {
  return base(
    <>
      <ellipse cx="9" cy="7" rx="6" ry="3" />
      <path d="M3 7v5c0 1.7 2.7 3 6 3s6-1.3 6-3V7" />
      <path d="M9 15c-3.3 0-6-1.3-6-3v5c0 1.7 2.7 3 6 3 1 0 2-.1 2.8-.4" />
      <circle cx="17" cy="16" r="4" />
    </>,
  );
}
