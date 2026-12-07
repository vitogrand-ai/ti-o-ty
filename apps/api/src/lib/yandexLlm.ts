/**
 * Клиент Yandex AI Studio (Foundation Models) — генерация текста.
 * Перенесён из VIVA RENT CRM без изменений логики.
 *
 * Зачем Яндекс рядом с OpenRouter: переписка с клиентами — персональные
 * данные, и с Яндексом их обработка остаётся в РФ. Прокси не нужен.
 *
 * Модуль намеренно тонкий: один REST-вызов, без SDK. Идентификаторы моделей и
 * каталог задаются окружением — линейка Яндекса обновляется часто, и менять их
 * не должно требовать правки кода.
 *
 * Используется OpenAI-совместимый эндпоинт, а не «родной» foundationModels:
 * новые модели (Alice AI LLM Flash) на родном отвечают 400 «Model is not
 * available via gRPC API. Please use HTTP OpenAI API instead». Совместимый путь
 * работает и для флагмана, поэтому код один на всех.
 */
import { log } from "./log";

/** Синхронная генерация текста (OpenAI-совместимый путь). */
const ENDPOINT = "https://llm.api.cloud.yandex.net/v1/chat/completions";

/**
 * Модель для черновиков ответа клиенту. Флагман: лучше держит диалог и
 * вытягивает смысл из всей переписки — а текст уходит живому человеку.
 */
export const DRAFT_MODEL = process.env.YANDEX_MODEL_DRAFT ?? "aliceai-llm";

/**
 * Модель для разбора заявки в поля. Задача механическая, объём массовый —
 * берём быструю и дешёвую.
 */
export const EXTRACT_MODEL =
  process.env.YANDEX_MODEL_EXTRACT ?? "aliceai-llm-flash";

/** Сколько ждём ответа модели, прежде чем сдаться. */
const TIMEOUT_MS = 60_000;

/** Настроен ли доступ к моделям. */
export function yandexConfigured(): boolean {
  return !!(process.env.YANDEX_API_KEY && process.env.YANDEX_FOLDER_ID);
}

/** Адрес модели в формате Яндекса: gpt://<каталог>/<модель>/latest */
function modelUri(model: string): string {
  const folder = process.env.YANDEX_FOLDER_ID ?? "";
  // Полный URI в переменной окружения тоже принимаем — удобно для экспериментов
  return model.startsWith("gpt://") ? model : `gpt://${folder}/${model}/latest`;
}

/**
 * Яндекс не принял ключ (401/403): истёк срок, отозван или у сервисного
 * аккаунта нет роли. Повтор тут не поможет — нужен администратор, поэтому
 * роуты отличают эту ошибку от случайного сбоя.
 */
export class YandexAuthError extends Error {}

interface CompletionResponse {
  choices?: { message?: { content?: string }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

export interface CompleteArgs {
  /** Идентификатор модели (см. DRAFT_MODEL / EXTRACT_MODEL) */
  model: string;
  /** Системные блоки: роль, правила, прайс. Склеиваются в одно сообщение. */
  system: string[];
  /** Запрос пользователя (у нас — контекст диалога) */
  user: string;
  maxTokens: number;
  /** 0 — предсказуемо (разбор в поля), 0.3–0.6 — живее (черновик письма) */
  temperature?: number;
}

/**
 * Один запрос к модели. Возвращает текст ответа.
 *
 * Ошибки не глотаем: вызывающий роут покажет менеджеру, что помощник не
 * ответил, — молча подсунуть пустой черновик хуже, чем честно сказать «не
 * получилось».
 */
export async function yandexComplete(args: CompleteArgs): Promise<string> {
  const key = process.env.YANDEX_API_KEY;
  if (!key || !process.env.YANDEX_FOLDER_ID) {
    throw new Error("Не заданы YANDEX_API_KEY и YANDEX_FOLDER_ID");
  }

  const body = {
    // В OpenAI-совместимом API модель задаётся тем же gpt://-адресом
    model: modelUri(args.model),
    stream: false,
    temperature: args.temperature ?? 0.3,
    max_tokens: args.maxTokens,
    messages: [
      ...args.system
        .filter(Boolean)
        .map((content) => ({ role: "system" as const, content })),
      { role: "user" as const, content: args.user },
    ],
  };

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Api-Key ${key}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    // Тело ошибки полезно (не та модель, нет прав, кончились деньги),
    // но в лог оно идёт без ключа — он только в заголовке
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    log("error", {
      event: "yandexLlm",
      status: res.status,
      modelUri: body.model,
      detail,
    });
    const message = `Yandex AI Studio ответил ${res.status}: ${detail}`;
    if (res.status === 401 || res.status === 403) {
      throw new YandexAuthError(message);
    }
    throw new Error(message);
  }

  const data = (await res.json()) as CompletionResponse;
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error("Модель вернула пустой ответ");

  // Расход токенов пригодится, когда будем считать счёт
  log("info", {
    event: "yandexLlm",
    model: args.model,
    inputTokens: Number(data.usage?.prompt_tokens ?? 0),
    outputTokens: Number(data.usage?.completion_tokens ?? 0),
  });
  return text;
}

/**
 * Проверка доступа: короткий запрос к модели черновиков.
 * Используется скриптом проверки после настройки ключа.
 */
export async function yandexPing(): Promise<string> {
  return yandexComplete({
    model: DRAFT_MODEL,
    system: ["Отвечай одним словом."],
    user: "Скажи «готово».",
    maxTokens: 20,
    temperature: 0,
  });
}
