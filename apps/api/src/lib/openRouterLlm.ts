/**
 * Клиент OpenRouter — генерация текста (перенесён из VIVA RENT CRM).
 *
 * Переписка при этом уходит за рубеж — это осознанный выбор владельца:
 * переключатель провайдера в «Настройках», рядом есть Яндекс (данные в РФ).
 *
 * OpenRouter не пускает российские адреса, поэтому с прода запрос идёт через
 * HTTP-прокси за рубежом (`OPENROUTER_PROXY`). Прокси видит только CONNECT:
 * TLS до OpenRouter сквозной.
 */
import { log } from "./log";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const TIMEOUT_MS = 90_000;

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export function openRouterConfigured(): boolean {
  return !!process.env.OPENROUTER_API_KEY;
}

/** Ключ не принят или кончились деньги: повтор не поможет, нужен человек. */
export class OpenRouterAuthError extends Error {}

interface ChatResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** Один запрос к модели. Возвращает текст ответа (может быть пустым). */
export async function openRouterChat(args: {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature?: number;
}): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Не задан OPENROUTER_API_KEY");
  const proxy = process.env.OPENROUTER_PROXY;

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: args.model,
      messages: args.messages,
      max_tokens: args.maxTokens,
      temperature: args.temperature ?? 0.4,
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(proxy ? { proxy } : {}),
  });

  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    log("error", { event: "openRouter", status: res.status, detail });
    const message = `OpenRouter ответил ${res.status}: ${detail}`;
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      throw new OpenRouterAuthError(message);
    }
    throw new Error(message);
  }

  const data = (await res.json()) as ChatResponse;
  log("info", {
    event: "openRouter",
    model: args.model,
    inputTokens: Number(data.usage?.prompt_tokens ?? 0),
    outputTokens: Number(data.usage?.completion_tokens ?? 0),
    cost: data.usage?.cost,
  });
  return (data.choices?.[0]?.message?.content ?? "").trim();
}
