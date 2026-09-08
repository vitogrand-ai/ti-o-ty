/**
 * SMS — запасной канал уведомлений (доработка 7, п. 2).
 *
 * Нужен клиентам, которых нет ни в одном мессенджере: у химчистки это заметная
 * доля возрастной аудитории. Автоуведомления берут SMS последним в очереди
 * каналов, когда клиент нигде нам не писал.
 *
 * Провайдер по умолчанию — `log`: сообщение только пишется в лог, наружу
 * ничего не уходит и деньги не тратятся. Так модуль безопасно показывать
 * заказчику до согласования. Реальная отправка включается переменной
 * SMS_PROVIDER=smsc и ключами оператора.
 *
 * ENV:
 *   SMS_PROVIDER   — log (по умолчанию) | smsc
 *   SMSC_LOGIN     — логин личного кабинета smsc.ru
 *   SMSC_PASSWORD  — пароль (или MD5-хеш пароля)
 *   SMS_SENDER     — имя отправителя, согласованное с оператором
 */
import { log } from "../lib/log";

const SMSC_API = "https://smsc.ru/sys/send.php";

/** Режим работы канала: реальная отправка или запись в лог. */
export function smsProvider(): "log" | "smsc" {
  return process.env.SMS_PROVIDER === "smsc" ? "smsc" : "log";
}

/**
 * Готов ли канал. В режиме `log` — всегда: он ничего не требует и специально
 * задуман как безопасная заглушка.
 */
export function smsConfigured(): boolean {
  if (smsProvider() === "log") return true;
  return !!process.env.SMSC_LOGIN && !!process.env.SMSC_PASSWORD;
}

/** Результат отправки — его пишет в журнал вызывающий код. */
export interface SmsResult {
  /** Идентификатор сообщения у оператора (для разбора претензий) */
  externalId?: string;
  /** Списанная стоимость, если оператор её вернул */
  cost?: number;
  /** Ушло ли на самом деле (в режиме `log` — нет) */
  delivered: boolean;
}

/**
 * Телефон в формате оператора: только цифры, российский номер приводится к
 * одиннадцати знакам с семёркой. Пустая строка означает «отправлять некуда».
 */
export function smsPhone(raw?: string | null): string {
  if (!raw) return "";
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8"))
    digits = `7${digits.slice(1)}`;
  if (digits.length === 10) digits = `7${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : "";
}

interface SmscResponse {
  id?: number;
  cnt?: number;
  cost?: string;
  error?: string;
  error_code?: number;
}

/**
 * Отправка SMS. Бросает исключение при отказе оператора — вызывающий код
 * записывает причину в журнал уведомлений и показывает её менеджеру.
 */
export async function sendSms(phone: string, text: string): Promise<SmsResult> {
  const to = smsPhone(phone);
  if (!to) throw new Error(`Некорректный номер для SMS: «${phone}»`);
  const body = text.trim();
  if (!body) throw new Error("Пустой текст SMS");

  if (smsProvider() === "log") {
    // Режим черновика: показываем, что и кому ушло бы, но не отправляем.
    log("info", { event: "sms.dryrun", to, chars: body.length, text: body });
    return { delivered: false };
  }

  const login = process.env.SMSC_LOGIN;
  const password = process.env.SMSC_PASSWORD;
  if (!login || !password) {
    throw new Error("SMS не настроены (SMSC_LOGIN / SMSC_PASSWORD)");
  }

  const params = new URLSearchParams({
    login,
    psw: password,
    phones: to,
    mes: body,
    fmt: "3", // ответ в JSON
    charset: "utf-8",
  });
  const sender = process.env.SMS_SENDER;
  if (sender) params.set("sender", sender);

  const res = await fetch(SMSC_API, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`SMSC ответил ${res.status}: ${raw}`);

  let data: SmscResponse;
  try {
    data = JSON.parse(raw) as SmscResponse;
  } catch {
    throw new Error(`SMSC вернул неразборчивый ответ: ${raw.slice(0, 200)}`);
  }
  if (data.error) {
    throw new Error(`SMSC: ${data.error} (код ${data.error_code ?? "?"})`);
  }

  return {
    externalId: data.id ? String(data.id) : undefined,
    cost: data.cost ? Number(data.cost) : undefined,
    delivered: true,
  };
}
