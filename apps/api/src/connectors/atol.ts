/**
 * Оператор фискальных данных «АТОЛ Онлайн», API v4
 * (https://online.atol.ru/possystem/v4).
 *
 * Токен авторизации живёт 24 часа — кешируем в модуле и обновляем заранее
 * (за час до истечения), чтобы отправка чека не спотыкалась о протухший
 * токен под нагрузкой. Продажа и возврат прихода — разные ручки API,
 * поэтому нужную выбираем по полю `operation` в теле запроса, которое перед
 * отправкой из тела вырезаем — сам АТОЛ этого поля не ждёт.
 *
 * ENV:
 *   ATOL_LOGIN            — логин кабинета АТОЛ Онлайн
 *   ATOL_PASSWORD         — пароль кабинета
 *   ATOL_GROUP_CODE       — код группы ККТ (часть пути в URL)
 *   ATOL_COMPANY_INN      — ИНН организации (пробивается в каждом чеке)
 *   ATOL_PAYMENT_ADDRESS  — адрес расчётов по умолчанию, если не задан
 *                           в настройках кассы (Setting['fiscal'].paymentAddress)
 *   ATOL_SANDBOX          — если задан (любое непустое значение), запросы
 *                           идут в тестовый контур оператора, а не в боевой
 */
import { log } from "../lib/log";

const PROD_BASE = "https://online.atol.ru/possystem/v4";
const SANDBOX_BASE = "https://testonline.atol.ru/possystem/v4";

function baseUrl(): string {
  return process.env.ATOL_SANDBOX ? SANDBOX_BASE : PROD_BASE;
}

/** Все ключи на месте — без них к оператору обращаться бессмысленно. */
export function atolConfigured(): boolean {
  return !!(
    process.env.ATOL_LOGIN &&
    process.env.ATOL_PASSWORD &&
    process.env.ATOL_GROUP_CODE &&
    process.env.ATOL_COMPANY_INN
  );
}

function groupCode(): string {
  const code = process.env.ATOL_GROUP_CODE;
  if (!code) throw new Error("АТОЛ не настроен: не задан ATOL_GROUP_CODE");
  return code;
}

interface AtolErrorBody {
  error?: { code?: number; text?: string };
}

/** Одна позиция чека в формате, который ждёт АТОЛ. */
export interface AtolReceiptItem {
  name: string;
  price: number;
  quantity: number;
  sum: number;
  measurement_unit: string;
  payment_method: string;
  payment_object: string;
  vat: { type: string };
}

/**
 * Тело чека для АТОЛ. `operation` — служебное поле для этого файла (выбор
 * ручки sell/sell_refund), в HTTP-запрос не попадает.
 */
export interface AtolReceiptPayload {
  operation: "sell" | "sell_refund";
  external_id: string;
  timestamp: string;
  receipt: {
    client: { email?: string; phone?: string };
    company: {
      email: string;
      sno: string;
      inn: string;
      payment_address: string;
    };
    items: AtolReceiptItem[];
    payments: { type: number; sum: number }[];
    total: number;
  };
}

let tokenCache: { token: string; expiresAt: number } | null = null;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_MARGIN_MS = 60 * 60 * 1000; // обновляем за час до истечения

/** Токен авторизации, с кешем на процесс. */
async function getToken(): Promise<string> {
  if (
    tokenCache &&
    Date.now() < tokenCache.expiresAt - TOKEN_REFRESH_MARGIN_MS
  ) {
    return tokenCache.token;
  }

  const login = process.env.ATOL_LOGIN;
  const pass = process.env.ATOL_PASSWORD;
  if (!login || !pass) {
    throw new Error("АТОЛ не настроен: не заданы ATOL_LOGIN/ATOL_PASSWORD");
  }

  const res = await fetch(`${baseUrl()}/getToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, pass }),
  });
  const data = (await res.json().catch(() => null)) as
    | (AtolErrorBody & { token?: string })
    | null;

  if (!res.ok || !data?.token) {
    throw new Error(
      `АТОЛ: не удалось получить токен авторизации — ${
        data?.error?.text ?? res.statusText
      }`,
    );
  }

  tokenCache = { token: data.token, expiresAt: Date.now() + TOKEN_TTL_MS };
  return tokenCache.token;
}

/**
 * Отправка чека. Возвращает uuid документа у оператора — по нему потом
 * опрашивается результат фискализации (`atolReport`).
 */
export async function sendToAtol(
  payload: AtolReceiptPayload,
): Promise<{ uuid: string }> {
  const code = groupCode();
  const token = await getToken();
  const endpoint = payload.operation === "sell_refund" ? "sell_refund" : "sell";

  // `operation` — служебное поле этого файла, в теле запроса АТОЛ его нет
  const { operation: _operation, ...body } = payload;

  const res = await fetch(`${baseUrl()}/${code}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Token: token },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as
    | (AtolErrorBody & { uuid?: string })
    | null;

  if (!res.ok || !data?.uuid) {
    const reason = data?.error?.text ?? res.statusText;
    log("warn", { event: "atol.sell.failed", status: res.status, reason });
    throw new Error(`АТОЛ отклонил чек: ${reason}`);
  }
  return { uuid: data.uuid };
}

interface AtolReportBody {
  status?: "wait" | "done" | "fail";
  error?: { code?: number; text?: string };
  payload?: {
    fiscal_document_number?: number;
    fiscal_document_attribute?: number | string;
    ofd_receipt_url?: string;
  };
}

/**
 * Статус фискализации по uuid документа.
 * `wait` — ещё обрабатывается, `done` — есть номер ФД и признак,
 * `fail` — оператор отказал (причина в `error`).
 */
export async function atolReport(uuid: string): Promise<{
  status: "PENDING" | "DONE" | "ERROR";
  fiscalNumber?: string;
  fiscalSign?: string;
  ofdUrl?: string;
  error?: string;
}> {
  const code = groupCode();
  const token = await getToken();

  const res = await fetch(`${baseUrl()}/${code}/report/${uuid}`, {
    headers: { Token: token },
  });
  const data = (await res.json().catch(() => null)) as AtolReportBody | null;

  if (!res.ok || !data) {
    throw new Error(
      `АТОЛ: не удалось получить статус чека — ${res.statusText}`,
    );
  }

  if (data.status === "wait") return { status: "PENDING" };

  if (data.status === "fail") {
    return {
      status: "ERROR",
      error: data.error?.text ?? "Оператор отказал в фискализации",
    };
  }

  return {
    status: "DONE",
    fiscalNumber:
      data.payload?.fiscal_document_number !== undefined
        ? String(data.payload.fiscal_document_number)
        : undefined,
    fiscalSign:
      data.payload?.fiscal_document_attribute !== undefined
        ? String(data.payload.fiscal_document_attribute)
        : undefined,
    ofdUrl: data.payload?.ofd_receipt_url,
  };
}
