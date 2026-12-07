# CLAUDE.md — Ти-О-Ту CRM (TIOCRM)

Актуальное размещение и доступ после переноса в Incus: [deploy/OPERATIONS.md](deploy/OPERATIONS.md).
Перед задачами эксплуатации прочитайте этот файл. Рабочая CRM находится в контейнере `tio` на `viva-home`.
Постоянные правила для агента: [AGENTS.md](AGENTS.md).

Гид по кодовой базе для Claude Code и контрибьюторов. Все ответы и комментарии
в коде — **на русском**.

## Что это

CRM для «Ти-О-Ту» (ti-o-ty.ru) — химчистка обуви и ремонт сумок, СПб.
Основана на универсальном ядре CRM Base (`../NEWCRM`): сделки с настраиваемыми
воронками, клиенты, каталог услуг, задачи, омниканальные «Диалоги» (каркас),
аналитика, роли и аудит. Архитектура унаследована от VIVA RENT CRM
(`../VIVA RENT`) — там же референсы для модулей (коннекторы каналов, печать
документов, деплой). Бренд: фирменный синий `#000CBF`, брендбук —
`brand_assets/BRAND.md`. Порты dev: API **3002**, web **5174**, PostgreSQL
**5433** (сдвинуты, чтобы не конфликтовать с NEWCRM).

## Монорепо (Bun workspaces)

```
apps/api        Бэкенд: Bun + Hono + Prisma + PostgreSQL
apps/web        Фронт CRM: React 18 + TanStack Router/Query + Tailwind + Recharts + Vite
packages/shared Общие zod-схемы, роли (ROLE_ACCESS) и money-математика (@crmbase/shared)
```

Пакетный менеджер — **bun** (см. `.bun-version`). Зависимости: `bun install --frozen-lockfile`.

## Команды (из корня репозитория)

```bash
bun run dev:api            # API в watch-режиме (:3002)
bun run dev:web            # фронт (Vite dev, :5174)
bun run typecheck          # tsc по shared + api + web
bun run ci                 # Biome (lint + format), как в CI
bun run format             # Biome с автофиксом
bun run test               # юнит-тесты API (без БД)
bun run test:coverage      # они же + гейт покрытия
bun run test:integration   # интеграционные на реальной БД (нужен Docker/testcontainers)
```

БД (из `apps/api`): `db:generate`, `db:migrate` (dev), `db:deploy` (прод),
`db:seed`, `db:create-admin`, `db:studio`.

## Конвенции — важно

- **Миграции пишем руками.** НЕ запускать `prisma format` — он переформатирует
  всю схему. Правим `schema.prisma` точечно и добавляем миграцию в
  `apps/api/prisma/migrations/<timestamp>_<name>/migration.sql`. CI проверяет
  дрейф схема ⇔ миграции.
- **Тесты по расширению:** `*.test.ts` — юнит (чистые функции, без Docker),
  `*.itest.ts` — интеграционные (testcontainers), запускаются только
  `test:integration`. **Не гонять тесты по dev-БД.**
- **Гейт покрытия:** `apps/api/bunfig.toml`, порог 60% по каждому файлу.
- **Деньги — из одного места.** Вся математика суммы сделки — в
  `@crmbase/shared` (`dealAmount`, `lineTotal`, `subtotalOf`, `paidTotal`,
  `dueTotal`, `round2`). Не дублировать формулы в api/web.
- **Роли — единый источник правды:** `ROLE_ACCESS` в `@crmbase/shared` (меню и
  проверки). Роли: ADMIN / DIRECTOR / MANAGER / EMPLOYEE. Guard'ы API:
  `requireAuth` + `requireRole/requireManager/requireStaff` (`src/auth.ts`).
- **Воронки:** в каждой ровно один этап WON и один LOST (создаются
  автоматически, не удаляются); сделка в финальном этапе получает `closedAt`,
  проигранная — `lostReason`. Инварианты — в `routes/pipelines.ts`.
- **Ошибки API** — единый маппинг в `app.ts` (`onError`): ZodError → 400,
  P2002 → 409, P2025 → 404, P2003 → 409. Бизнес-конфликты роуты отдают сами
  осмысленным 409 (дубль телефона, удаление занятой сущности).
- **Сериализация** — все ответы через `serialize()` (Decimal → number,
  Date → ISO-строка).
- **Вебхуки — fail-closed:** без секрета в окружении приём отключён
  (`lib/webhookAuth.ts`).
- **Публичные роуты** (`routes/publicOrder.ts`, `routes/publicLead.ts`) — без
  авторизации намеренно; защита — неугадываемый токен в ссылке, секрет вебхука,
  honeypot и `allowHit` из `lib/rateLimit.ts`. Границей приватности служит явный
  `select` в роуте: новое поле сделки наружу само не попадает. Страницы наружу —
  серверный HTML (`lib/publicPage.ts`), а не SPA: общий API за пределы CRM не
  выносим.
- **Правила — отдельно от БД.** Чистую логику держим в `lib/*` без импорта
  prisma (`portal.ts`, `dialogQuality.ts`, `siteLead.ts`, `afterSaleText.ts`,
  `notifyRules.ts`, `unitRules.ts`, `commerceml.ts`) — она покрывается
  unit-тестами без Docker, а работа с базой живёт рядом (`afterSale.ts`,
  `notify.ts`, `units.ts`) и проверяется интеграционно.
- **Доработка 7 — за флагами.** Десять несогласованных модулей
  (автоуведомления, SMS, касса 54-ФЗ, штрих-коды, склад, зарплата, курьеры,
  жалобы, PWA, филиалы и 1С) включаются в `Setting['features']` и по
  умолчанию выключены. Новый код доработки живёт в отдельных файлах
  (`packages/shared/src/dorabotka7.ts`, `apps/web/src/lib/{types7,queries7}.ts`,
  `apps/web/src/components/Settings7.tsx`), чтобы откат был точечным. Роуты
  закрыты `requireFeature(...)` из `lib/features.ts` и при выключенном модуле
  отвечают 404, а не 403: раздела для внешнего наблюдателя не существует.
  Порядок отката — в `ДОРАБОТКА-7.md`.

## Секреты

В git не коммитим (`.gitignore` закрывает `*.env`). Локально —
`apps/api/.env`; в проде `NODE_ENV=production` требует длинный `JWT_SECRET`
(иначе API не стартует).

## Git / PR

Работаем в ветках, PR в `main`. Коммитим/пушим только по запросу владельца.
Секреты и реальные ПДн в коммиты/логи/скриншоты не попадают.
