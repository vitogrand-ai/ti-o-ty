import { Prisma } from "@prisma/client";
import { Hono } from "hono";
import { revision9 } from "./routes/revision9";
import { HTTPException } from "hono/http-exception";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { ZodError } from "zod";
import { auditMiddleware } from "./audit";
import { prisma } from "./db";
import { log } from "./lib/log";
import { itTickets } from "./routes/itTickets";
import { itWorker } from "./routes/itWorker";
import { messengerHealth } from "./lib/messengerHealth";
import { redactSecrets } from "./lib/logRedact";

import { analytics } from "./routes/analytics";
import { audit } from "./routes/audit";
import { auth } from "./routes/auth";
import { categories } from "./routes/categories";
import { clients } from "./routes/clients";
import { deals } from "./routes/deals";
import { expenses } from "./routes/expenses";
import { finance } from "./routes/finance";
import { inbox } from "./routes/inbox";
import { interactions } from "./routes/interactions";
import { loyalty } from "./routes/loyalty";
import { notifications } from "./routes/notifications";
import { partners } from "./routes/partners";
import { pipelines } from "./routes/pipelines";
import { products } from "./routes/products";
import { promotion } from "./routes/promotion";
import { publicLead } from "./routes/publicLead";
import { publicOrder } from "./routes/publicOrder";
import { customerCare, careSurveyPublic } from "./routes/customerCare";
import { search } from "./routes/search";
import { settings } from "./routes/settings";
import { assist } from "./routes/assist";
import { sources } from "./routes/sources";
import { tasks } from "./routes/tasks";
import { users } from "./routes/users";
import { revision8 } from "./routes/revision8";
import { inboxMedia } from "./routes/inboxMedia";
import { workshop } from "./routes/workshop";

// ─── Доработка 7 (за флагами; см. lib/features.ts) ───
import { branches } from "./routes/branches";
import { complaints } from "./routes/complaints";
import { delivery } from "./routes/delivery";
import { exchange } from "./routes/exchange";
import { features } from "./routes/features";
import { fiscal } from "./routes/fiscal";
import { materials } from "./routes/materials";
import { notify } from "./routes/notify";
import { payroll } from "./routes/payroll";
import { units } from "./routes/units";

export interface AppOptions {
  /** Логи запросов. В тестах выключаем, чтобы не шуметь. */
  logger?: boolean;
  /** Журнал аудита изменяющих запросов. В тестах не нужен. */
  audit?: boolean;
}

/**
 * Собирает приложение со всеми роутами и единым обработчиком ошибок.
 * Вынесено из index.ts, чтобы то же приложение можно было поднимать в тестах
 * (через app.request()) без запуска сервера.
 */
export function createApp(opts: AppOptions = {}): Hono {
  const { logger: useLogger = true, audit: useAudit = true } = opts;
  const app = new Hono();

  // Структурный лог каждого запроса: request-id (для связки логов), метод, путь
  // (с редакцией секретов вебхуков), статус, длительность. JSON-строки удобно
  // грепать/парсить на сервере. Брошенные исключения логирует onError ниже.
  if (useLogger) {
    app.use("*", async (c, next) => {
      const reqId = crypto.randomUUID();
      c.set("reqId", reqId);
      const start = Date.now();
      await next();
      log("info", {
        reqId,
        method: c.req.method,
        path: redactSecrets(c.req.path),
        status: c.res.status,
        ms: Date.now() - start,
      });
    });
  }

  // Базовые заголовки безопасности. HSTS отдаёт слой HTTPS (nginx/certbot), а не
  // API (проксируется по http на localhost); кросс-origin изоляцию не включаем,
  // чтобы не мешать CRM на другом поддомене читать API.
  app.use(
    "*",
    secureHeaders({
      xFrameOptions: "DENY",
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: false,
      crossOriginResourcePolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // CORS: в проде — только домены из CORS_ORIGINS (через запятую), в dev — любой origin.
  const allowedOrigins = (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const isProd = process.env.NODE_ENV === "production";

  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (allowedOrigins.length === 0) {
          // Прод с пустым CORS_ORIGINS — fail-closed: не отражаем произвольный
          // origin (забытая переменная не должна открывать доступ всем). Штатный
          // деплой — CRM и API на одном домене, кросс-origin CORS там не нужен.
          if (isProd) return null;
          return origin ?? "*"; // dev: удобство — разрешаем всё
        }
        if (!origin) return allowedOrigins[0]; // запросы без Origin (curl, server-to-server)
        return allowedOrigins.includes(origin) ? origin : null; // не из списка — без CORS-заголовка
      },
      credentials: true,
    }),
  );

  app.get("/", (c) => c.json({ name: "Ти-О-Ту CRM API", status: "ok" }));
  // Liveness: процесс жив (для рестарт-политики systemd).
  app.get("/health", (c) => c.json({ status: "ok" }));
  // Для внешнего контроля: только итог без причин, ключей и данных клиентов.
  app.get("/health/channels", (c) => {
    const healthy = ["TELEGRAM", "WHATSAPP", "MAX"].every(channel => messengerHealth(channel)?.status === "ok");
    return c.json({ status: healthy ? "ok" : "degraded" }, healthy ? 200 : 503);
  });
  // Readiness: сервис реально готов — БД отвечает.
  app.get("/health/ready", async (c) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return c.json({ status: "ok" });
    } catch {
      return c.json({ status: "db_unavailable" }, 503);
    }
  });

  // Аудит всех изменяющих запросов (логирует после выполнения)
  if (useAudit) app.use("/api/*", auditMiddleware);

  const api = app.basePath("/api");
  api.route("/it-tickets", itTickets);
  api.route("/it-worker", itWorker);

  // Публичный роут авторизации (логин). Защита остальных групп — внутри их роутеров.
  api.route("/auth", auth);
  api.route("/users", users);
  api.route("/revision8", revision8);
  api.route("/inbox-media", inboxMedia);
  api.route("/audit", audit);
  api.route("/tasks", tasks);
  api.route("/interactions", interactions);
  api.route("/search", search);
  api.route("/categories", categories);
  api.route("/sources", sources);
  api.route("/products", products);
  api.route("/clients", clients);
  api.route("/pipelines", pipelines);
  api.route("/deals", deals);
  api.route("/partners", partners);
  api.route("/loyalty", loyalty);
  api.route("/analytics", analytics);
  api.route("/finance", finance);
  api.route("/expenses", expenses);
  api.route("/promotion", promotion);
  api.route("/notifications", notifications);
  api.route("/inbox", inbox);
  api.route("/workshop", workshop);
  api.route("/settings", settings);
  api.route("/assist", assist);
  api.route("/customer-care", customerCare);

  // ─── Доработка 7 ───
  // Роуты смонтированы всегда, но каждый закрыт `requireFeature(...)`: при
  // выключенном модуле они отвечают 404, как будто раздела не существует.
  // Так прод получает тот же код, что и ветка, и ничего не делает, пока
  // владелец не включит модуль в «Настройки → Модули».
  api.route("/revision9", revision9);
  api.route("/features", features);
  api.route("/notify", notify);
  api.route("/fiscal", fiscal);
  api.route("/units", units);
  api.route("/materials", materials);
  api.route("/payroll", payroll);
  api.route("/delivery", delivery);
  api.route("/complaints", complaints);
  api.route("/branches", branches);
  api.route("/exchange", exchange);

  // ─── Публичные роуты (без входа в CRM) ───
  // Страница заказа по неугадываемому токену и заявки с сайта. Авторизации
  // здесь нет намеренно; защита — токен в ссылке, секрет вебхука, honeypot
  // и ограничение частоты обращений (см. сами роутеры).
  api.route("/order", publicOrder);
  api.route("/care-survey", careSurveyPublic);
  api.route("/lead", publicLead);

  // Единый обработчик ошибок — отдаём понятный JSON
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    if (err instanceof ZodError) {
      return c.json({ error: "Ошибка валидации", issues: err.issues }, 400);
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2002") {
        return c.json(
          { error: "Запись с таким значением уже существует" },
          409,
        );
      }
      if (err.code === "P2025") {
        return c.json({ error: "Запись не найдена" }, 404);
      }
      if (err.code === "P2003") {
        // Нарушение внешнего ключа: ссылка на несуществующую запись
        // (напр. оплата к несуществующей сделке) или запись ещё используется.
        return c.json(
          { error: "Связанная запись не найдена или используется" },
          409,
        );
      }
      return c.json({ error: "Ошибка базы данных", code: err.code }, 400);
    }
    // Непредвиденная ошибка (500). Точка подключения Sentry/GlitchTip:
    // captureException(err) добавляется сюда без изменения остального кода.
    log("error", {
      reqId: c.get("reqId"),
      method: c.req.method,
      path: redactSecrets(c.req.path),
      err: String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    return c.json({ error: "Внутренняя ошибка сервера" }, 500);
  });

  return app;
}
