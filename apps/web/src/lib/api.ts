/**
 * Тонкий клиент над fetch. В dev запросы идут на /api (проксируется Vite на :3001).
 * Для прод-сборки можно задать VITE_API_URL.
 */
const BASE = (import.meta.env.VITE_API_URL ?? "") + "/api";
const TOKEN_KEY = "crmbase_token";

export class ApiError extends Error {
  status: number;
  /** Доп. данные ошибки (например, conflicts при 409) */
  data?: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// Колбэк, вызываемый при 401 (разлогин). Устанавливается из AuthProvider.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

/** Доп. опции запроса */
interface ReqOpts {
  /** Не разлогинивать при 401 (для фоновых опросов — не сбрасывать сессию из-за тика) */
  silentAuth?: boolean;
}

/**
 * Разбор тела ответа. Не-JSON (страница ошибки nginx при 502/504, обрыв
 * соединения) не должен превращаться в SyntaxError: иначе вместо понятного
 * «Ошибка запроса (502)» пользователь видит общее «не удалось выполнить
 * действие», а причина теряется.
 */
async function readJson(
  res: Response,
): Promise<{ error?: string } & Record<string, unknown>> {
  const text = await res.text().catch(() => "");
  if (!text) return {} as Record<string, unknown>;
  try {
    return JSON.parse(text);
  } catch {
    return {} as Record<string, unknown>;
  }
}

async function request<T>(
  path: string,
  options?: RequestInit,
  opts?: ReqOpts,
): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(BASE + path, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...options,
  });

  if (res.status === 204) return undefined as T;

  const data = await readJson(res);

  if (!res.ok) {
    // 401 — сбрасываем сессию (кроме логина и фоновых «тихих» опросов)
    if (
      res.status === 401 &&
      !path.startsWith("/auth/login") &&
      !opts?.silentAuth
    ) {
      onUnauthorized?.();
    }
    const msg = data?.error ?? `Ошибка запроса (${res.status})`;
    throw new ApiError(msg, res.status, data);
  }
  return data as T;
}

/** Загрузка файла (multipart). Content-Type выставляет браузер сам (boundary). */
async function upload<T>(path: string, formData: FormData): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  const data = await readJson(res);
  if (!res.ok) {
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(
      data?.error ?? `Ошибка загрузки (${res.status})`,
      res.status,
      data,
    );
  }
  return data as T;
}

/** Получение файла как Blob (для скачивания/просмотра с авторизацией). */
async function getBlob(path: string): Promise<Blob> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(BASE + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    if (res.status === 401) onUnauthorized?.();
    throw new ApiError(`Не удалось получить файл (${res.status})`, res.status);
  }
  return res.blob();
}

export const api = {
  get: <T>(path: string, opts?: ReqOpts) => request<T>(path, undefined, opts),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: (path: string) => request<void>(path, { method: "DELETE" }),
  upload,
  getBlob,
};
