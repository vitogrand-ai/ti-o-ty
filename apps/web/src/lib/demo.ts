/**
 * Демо-режим для статического хостинга (Netlify): подменяет fetch к /api/*
 * ответами из снапшота /demo-api/*.json (генерируется scripts/make-demo-snapshot.ts).
 * Включается сборкой с VITE_DEMO=1. Логин принимает любые данные, мутации
 * возвращают ошибку «изменения не сохраняются» (покажется тостом).
 */

const DEMO_USER = {
  id: "demo-admin",
  name: "Администратор",
  email: "admin@example.ru",
  role: "ADMIN",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const lc = (s: unknown) => String(s ?? "").toLowerCase();
const hit = (q: string, ...fields: unknown[]) =>
  fields.some((f) => lc(f).includes(q));

/** Снапшот-файл по пути API (без query): "deals/xyz" → /demo-api/deals/xyz.json */
async function snapshot(
  real: typeof fetch,
  path: string,
): Promise<unknown | null> {
  const res = await real(`/demo-api/${path}.json`);
  if (!res.ok) return null;
  return res.json();
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Фильтры списков — повторяют серверные query-параметры по снапшоту */
function applyFilters(path: string, data: any, q: URLSearchParams): any {
  const search = lc(q.get("search") ?? "");
  switch (path) {
    case "deals": {
      let rows: any[] = data.data ?? [];
      const by = (k: string) => q.get(k);
      if (by("pipelineId"))
        rows = rows.filter((d) => d.pipelineId === by("pipelineId"));
      if (by("stageId")) rows = rows.filter((d) => d.stageId === by("stageId"));
      if (by("clientId"))
        rows = rows.filter((d) => d.clientId === by("clientId"));
      if (by("ownerId")) rows = rows.filter((d) => d.ownerId === by("ownerId"));
      if (search)
        rows = rows.filter((d) =>
          hit(search, d.title, d.client?.name, d.number),
        );
      const total = rows.length;
      const totalSum = rows.reduce((s, d) => s + (d.amount ?? 0), 0);
      const offset = Number(q.get("offset") ?? 0);
      const limit = Number(q.get("limit") ?? 0);
      if (offset || limit)
        rows = rows.slice(offset, limit ? offset + limit : undefined);
      return { data: rows, total, totalSum };
    }
    case "clients": {
      let rows: any[] = data.data ?? [];
      if (search)
        rows = rows.filter((c) =>
          hit(search, c.name, c.phone, c.company, c.email),
        );
      return { ...data, data: rows, total: rows.length };
    }
    case "tasks": {
      let rows: any[] = data;
      if (q.get("done"))
        rows = rows.filter((t) => String(t.done) === q.get("done"));
      if (q.get("clientId"))
        rows = rows.filter((t) => t.clientId === q.get("clientId"));
      if (q.get("dealId"))
        rows = rows.filter((t) => t.dealId === q.get("dealId"));
      return rows;
    }
    case "interactions": {
      let rows: any[] = data;
      if (q.get("clientId"))
        rows = rows.filter((i) => i.clientId === q.get("clientId"));
      if (q.get("dealId"))
        rows = rows.filter((i) => i.dealId === q.get("dealId"));
      return rows;
    }
    case "products": {
      let rows: any[] = data;
      if (q.get("categoryId"))
        rows = rows.filter((p) => p.categoryId === q.get("categoryId"));
      if (q.get("active"))
        rows = rows.filter((p) => String(p.active) === q.get("active"));
      if (search) rows = rows.filter((p) => hit(search, p.name, p.sku));
      return rows;
    }
    case "inbox/conversations": {
      let rows: any[] = data;
      if (q.get("channel"))
        rows = rows.filter((c) => c.channel === q.get("channel"));
      // Как на сервере: по умолчанию архив скрыт, hidden=true — только архив
      const hidden = q.get("hidden");
      if (hidden !== "all")
        rows = rows.filter((c) => !!c.closed === (hidden === "true"));
      return rows;
    }
    case "audit": {
      const limit = Number(q.get("limit") ?? 0);
      return limit ? (data as any[]).slice(0, limit) : data;
    }
    default:
      return data;
  }
}

/** Глобальный поиск (Ctrl+K) — собираем из снапшотов списков */
async function globalSearch(real: typeof fetch, qRaw: string) {
  const q = lc(qRaw.trim());
  const [deals, clients, products] = await Promise.all([
    snapshot(real, "deals") as Promise<any>,
    snapshot(real, "clients") as Promise<any>,
    snapshot(real, "products") as Promise<any>,
  ]);
  return json({
    deals: (deals?.data ?? [])
      .filter((d: any) => hit(q, d.title, d.client?.name, d.number))
      .slice(0, 8)
      .map((d: any) => ({
        id: d.id,
        number: d.number,
        title: d.title,
        clientName: d.client?.name ?? "",
        amount: d.amount,
        stage: {
          name: d.stage?.name ?? "",
          kind: d.stage?.kind ?? "OPEN",
          color: d.stage?.color ?? null,
        },
      })),
    clients: (clients?.data ?? [])
      .filter((c: any) => hit(q, c.name, c.phone, c.company))
      .slice(0, 8)
      .map((c: any) => ({
        id: c.id,
        name: c.name,
        phone: c.phone ?? null,
        company: c.company ?? null,
      })),
    products: ((products as any[]) ?? [])
      .filter((p: any) => hit(q, p.name, p.sku))
      .slice(0, 8)
      .map((p: any) => ({
        id: p.id,
        name: p.name,
        sku: p.sku ?? null,
        category: p.category?.name ?? null,
        price: p.price,
      })),
  });
}

/** Плашка внизу экрана: посетитель демо должен видеть, что данные не сохраняются */
function mountDemoBanner() {
  const el = document.createElement("div");
  el.textContent = "Демо-версия для просмотра — изменения не сохраняются";
  el.style.cssText = [
    "position:fixed",
    "bottom:12px",
    "left:50%",
    "transform:translateX(-50%)",
    "z-index:9999",
    "padding:6px 14px",
    "border-radius:999px",
    "background:#070b4a",
    "color:#fff",
    "font:600 12px/1.4 Inter,system-ui,sans-serif",
    "box-shadow:0 6px 20px rgba(0,12,191,0.32)",
    "pointer-events:none",
    "opacity:0.92",
  ].join(";");
  document.body.appendChild(el);
}

export function installDemoApi() {
  mountDemoBanner();
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = new URL(rawUrl, window.location.origin);
    if (!url.pathname.startsWith("/api/"))
      return real(input as RequestInfo, init);

    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const path = url.pathname.slice("/api/".length);

    if (method === "POST" && path === "auth/login")
      return json({ token: "demo-token", user: DEMO_USER });
    if (method !== "GET")
      return json({ error: "Демо-режим: изменения не сохраняются" }, 403);
    if (path === "search")
      return globalSearch(real, url.searchParams.get("q") ?? "");

    const data = await snapshot(real, path);
    if (data === null)
      return json({ error: "Раздел недоступен в демо-версии" }, 404);
    return json(applyFilters(path, data, url.searchParams));
  };
}
