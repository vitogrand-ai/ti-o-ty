/**
 * Снимок демо-данных для статической демо-сборки (см. src/lib/demo.ts).
 * Ходит в локальный API (должен быть запущен и засижен) и складывает JSON
 * в apps/web/demo-api/ — эту папку копируем в dist/ перед деплоем демо.
 *
 * Запуск из apps/web:  bun run scripts/make-demo-snapshot.ts
 * Доступы можно переопределить: SNAP_EMAIL / SNAP_PASSWORD (по умолчанию —
 * демо-админ из сида).
 */
import { write } from "bun";
import { join } from "node:path";

const API = process.env.SNAP_API ?? "http://localhost:3002";
const EMAIL = process.env.SNAP_EMAIL ?? "admin@example.ru";
const PASSWORD = process.env.SNAP_PASSWORD ?? "admin123";
const OUT = join(import.meta.dir, "..", "demo-api");

const login = await fetch(`${API}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) throw new Error(`Логин не удался: ${login.status}`);
const { token } = (await login.json()) as { token: string };

async function get(path: string): Promise<any> {
  const res = await fetch(`${API}/api${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

async function save(name: string, data: unknown) {
  // Bun.write сам создаёт недостающие папки
  await write(join(OUT, `${name}.json`), JSON.stringify(data));
  console.log(`  ✓ ${name}.json`);
}

console.log(`📸 Снимаю демо-данные с ${API} → ${OUT}`);

// Списки и справочники (query-фильтры применяет демо-шим на клиенте)
const pipelines = await get("/pipelines");
await save("pipelines", pipelines);
const deals = await get("/deals");
await save("deals", deals);
const clients = await get("/clients");
await save("clients", clients);
for (const name of [
  "products",
  "categories",
  "sources",
  "tasks",
  "users",
  "audit",
  "settings",
]) {
  await save(name, await get(`/${name}`));
}

// Аналитика (в демо один и тот же ответ для любого периода)
for (const name of [
  "summary",
  "revenue-by-month",
  "by-source",
  "by-owner",
  "top-products",
]) {
  await save(`analytics/${name}`, await get(`/analytics/${name}`));
}
const defaultPipeline = pipelines.find((p: any) => p.isDefault) ?? pipelines[0];
await save(
  "analytics/funnel",
  await get(`/analytics/funnel?pipelineId=${defaultPipeline.id}`),
);

// Диалоги
await save("inbox/unread-count", await get("/inbox/unread-count"));
const conversations = await get("/inbox/conversations");
await save("inbox/conversations", conversations);
for (const c of conversations) {
  await save(
    `inbox/conversations/${c.id}`,
    await get(`/inbox/conversations/${c.id}`),
  );
}

// Карточки сделок и клиентов + лента взаимодействий (собираем без дублей)
const interactionsById = new Map<string, any>();
for (const d of deals.data) {
  await save(`deals/${d.id}`, await get(`/deals/${d.id}`));
  for (const i of await get(`/interactions?dealId=${d.id}`))
    interactionsById.set(i.id, i);
}
for (const c of clients.data) {
  await save(`clients/${c.id}`, await get(`/clients/${c.id}`));
  for (const i of await get(`/interactions?clientId=${c.id}`))
    interactionsById.set(i.id, i);
}
await save("interactions", [...interactionsById.values()]);

// Программа лояльности: параметры, сводка и счёт по каждому клиенту
// (у не вступивших ответ { enrolled: false } — панель покажет приглашение)
for (const name of ["settings", "summary"]) {
  await save(`loyalty/${name}`, await get(`/loyalty/${name}`));
}
for (const c of clients.data) {
  await save(
    `loyalty/accounts/${c.id}`,
    await get(`/loyalty/accounts/${c.id}`),
  );
}

console.log("✅ Снапшот готов");
