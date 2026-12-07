/**
 * Модель ИИ-помощника: один запрос к выбранному провайдеру — OpenRouter или
 * Yandex AI Studio. Выбор в «Настройках» (`aiDuty.provider`), без выкладки.
 *
 * Если у выбранного провайдера нет ключа на сервере, берём второго: кнопка ✨
 * не должна пропадать из-за одной настройки. Перенесено из VIVA RENT CRM.
 */
import type { AiProvider } from "@crmbase/shared";
import {
  OpenRouterAuthError,
  openRouterChat,
  openRouterConfigured,
} from "./openRouterLlm";
import {
  type CompleteArgs,
  DRAFT_MODEL,
  YandexAuthError,
  yandexComplete,
  yandexConfigured,
} from "./yandexLlm";

/** Модель OpenRouter по умолчанию: текст уходит клиенту — берём сильную. */
export const OR_DRAFT_MODEL =
  process.env.OPENROUTER_MODEL_DRAFT ?? "anthropic/claude-sonnet-5.5";

/** Кто ответит: выбранный, если у него есть ключ, иначе второй; null — никто. */
export function pickProvider(
  preferred: AiProvider,
  ready: Record<AiProvider, boolean>,
): AiProvider | null {
  if (ready[preferred]) return preferred;
  const other: AiProvider =
    preferred === "openrouter" ? "yandex" : "openrouter";
  return ready[other] ? other : null;
}

export function providersReady(): Record<AiProvider, boolean> {
  return { openrouter: openRouterConfigured(), yandex: yandexConfigured() };
}

/** Ключ не принят или кончились деньги — повтор не поможет. */
export function isAuthError(e: unknown): boolean {
  return e instanceof YandexAuthError || e instanceof OpenRouterAuthError;
}

/** Модель провайдера: у Яндекса — из окружения, у OpenRouter — из настроек. */
export function modelFor(provider: AiProvider, model = ""): string {
  if (provider === "yandex") return DRAFT_MODEL;
  return model.trim() || OR_DRAFT_MODEL;
}

export type AiEngine = { provider: AiProvider; model: string };

/** Один запрос к модели выбранного провайдера. */
export async function assistComplete(
  engine: AiEngine,
  args: Omit<CompleteArgs, "model">,
): Promise<string> {
  if (engine.provider === "yandex") {
    return yandexComplete({ ...args, model: engine.model });
  }
  const content = await openRouterChat({
    model: engine.model,
    maxTokens: args.maxTokens,
    temperature: args.temperature ?? 0.3,
    messages: [
      ...args.system
        .filter(Boolean)
        .map((content) => ({ role: "system" as const, content })),
      { role: "user" as const, content: args.user },
    ],
  });
  if (!content) throw new Error("Модель вернула пустой ответ");
  return content;
}
