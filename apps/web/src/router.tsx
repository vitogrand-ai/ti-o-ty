/**
 * Маршруты приложения. Все страницы — через lazyRouteComponent (code-splitting).
 * Доступ по ролям обеспечивают ROLE_ACCESS (меню) и guard'ы API; роутер
 * дополнительно ничего не прячет — источник правды доступа это сервер.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { Layout } from "./components/Layout";
import { ErrorState, Loading } from "./components/ui";

const rootRoute = createRootRoute({ component: Layout });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: lazyRouteComponent(
    () => import("./pages/DashboardPage"),
    "DashboardPage",
  ),
});

const funnelRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/funnel",
  component: lazyRouteComponent(
    () => import("./pages/FunnelPage"),
    "FunnelPage",
  ),
});

const plannerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/planner",
  component: lazyRouteComponent(
    () => import("./pages/PlannerPage"),
    "PlannerPage",
  ),
});

// «Продвижение» переехало в «Финансы» вкладкой «Маркетинг» (доработка 6, п. 9).
// Адрес оставлен: на него ведут старые закладки и ссылки из писем.
const promotionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/promotion",
  component: lazyRouteComponent(
    () => import("./pages/FinancePage"),
    "MarketingRoute",
  ),
});

const workshopRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workshop",
  validateSearch: (s: Record<string, unknown>) => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/WorkshopPage"),
    "WorkshopPage",
  ),
});

const partnersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/partners",
  component: lazyRouteComponent(
    () => import("./pages/PartnersPage"),
    "PartnersPage",
  ),
});

// Финансы = деньги + вкладки «Отчёты» и «Маркетинг» (доработка 6, п. 9)
const financeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/finance",
  validateSearch: (s: Record<string, unknown>) => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/FinancePage"),
    "FinancePage",
  ),
});

const dealsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/deals",
  validateSearch: (s: Record<string, unknown>) => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: lazyRouteComponent(() => import("./pages/DealsPage"), "DealsPage"),
});

const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  // Диплинк ?open=<id> — открыть конкретный диалог (из отчётов, уведомлений)
  validateSearch: (s: Record<string, unknown>): { open?: string } => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: lazyRouteComponent(() => import("./pages/InboxPage"), "InboxPage"),
});

const clientsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/clients",
  validateSearch: (s: Record<string, unknown>) => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/ClientsPage"),
    "ClientsPage",
  ),
});

const productsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products",
  validateSearch: (s: Record<string, unknown>) => ({
    q: typeof s.q === "string" ? s.q : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/ProductsPage"),
    "ProductsPage",
  ),
});

const tasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks",
  component: lazyRouteComponent(() => import("./pages/TasksPage"), "TasksPage"),
});

// Тот же экран с вкладками, но открытый сразу на «Отчётах» — для ролей,
// которым деньги не показываем
const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  validateSearch: (s: Record<string, unknown>) => ({
    tab: typeof s.tab === "string" ? s.tab : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/FinancePage"),
    "ReportsRoute",
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("./pages/SettingsPage"),
    "SettingsPage",
  ),
});

const usersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/users",
  component: lazyRouteComponent(() => import("./pages/UsersPage"), "UsersPage"),
});

const auditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/audit",
  component: lazyRouteComponent(() => import("./pages/AuditPage"), "AuditPage"),
});

// ─── Доработка 7 ───
// Маршруты объявлены всегда, а пункты меню появляются только при включённом
// модуле (Layout сверяется с флагами). Сами страницы тоже проверяют флаг и при
// выключенном модуле показывают объяснение вместо пустого экрана: по прямой
// ссылке из закладок сюда можно попасть и с выключенным разделом.

const deliveryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/delivery",
  validateSearch: (s: Record<string, unknown>) => ({
    date: typeof s.date === "string" ? s.date : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/DeliveryPage"),
    "DeliveryPage",
  ),
});

const materialsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/materials",
  component: lazyRouteComponent(
    () => import("./pages/MaterialsPage"),
    "MaterialsPage",
  ),
});

const complaintsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/complaints",
  validateSearch: (s: Record<string, unknown>) => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/ComplaintsPage"),
    "ComplaintsPage",
  ),
});

const payrollRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/payroll",
  validateSearch: (s: Record<string, unknown>) => ({
    period: typeof s.period === "string" ? s.period : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/PayrollPage"),
    "PayrollPage",
  ),
});

const helpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/help",
  component: lazyRouteComponent(() => import("./pages/HelpPage"), "HelpPage"),
});
const itTicketsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/it-tickets",
  component: lazyRouteComponent(() => import("./pages/ItTicketsPage"), "ItTicketsPage"),
  validateSearch: (s: Record<string, unknown>): { open?: string } => ({
    open: typeof s.open === "string" ? s.open : undefined,
  }),
});
const albumsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/albums",
  component: lazyRouteComponent(
    () => import("./pages/AlbumsPage"),
    "AlbumsPage",
  ),
});
const routeTree = rootRoute.addChildren([
  itTicketsRoute,
  helpRoute,
  albumsRoute,
  indexRoute,
  funnelRoute,
  plannerRoute,
  promotionRoute,
  partnersRoute,
  workshopRoute,
  financeRoute,
  dealsRoute,
  inboxRoute,
  clientsRoute,
  productsRoute,
  tasksRoute,
  reportsRoute,
  settingsRoute,
  usersRoute,
  auditRoute,
  // Доработка 7
  deliveryRoute,
  materialsRoute,
  complaintsRoute,
  payrollRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingComponent: Loading,
  defaultErrorComponent: () => (
    <ErrorState title="Ошибка на странице" onRetry={() => location.reload()} />
  ),
  defaultNotFoundComponent: () => (
    <ErrorState
      title="Страница не найдена"
      hint="Проверьте адрес или вернитесь на дашборд."
    />
  ),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
