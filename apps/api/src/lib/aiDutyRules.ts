/**
 * Правила ИИ-дежурного: отвечать ли на диалог и в каком объёме.
 *
 * Только чистые функции, без Prisma, каналов и модели: решение «промолчать /
 * ответить» проверяется юнит-тестами. Ошибка здесь стоит дорого — клиенту
 * уйдёт лишнее сообщение или диалог промолчит всю ночь. Перенесено из
 * VIVA RENT CRM; темы для молчания переписаны под мастерскую.
 */
import {
  type AiDutySettings,
  DEFAULT_AI_DUTY,
  aiDutySettings,
} from "@crmbase/shared";

/** Автор исходящих от дежурного. По нему же считаем лимит на диалог. */
export const AI_AUTHOR = "ИИ-дежурный";

/** Настройки дежурства с подставленными умолчаниями. */
export function mergeAiDuty(raw: unknown): AiDutySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_AI_DUTY;
  }
  const parsed = aiDutySettings.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_AI_DUTY;
}

/** Сообщение диалога в объёме, которого хватает для решения. */
export type DutyMessage = {
  direction: "IN" | "OUT";
  text?: string | null;
  author?: string | null;
};

/**
 * Темы, на которых дежурный обязан промолчать: цена ошибки несопоставима с
 * ценой паузы до утра. Клиент, у которого «испортили вещь» или «верните
 * деньги», от вежливого автоответа злится сильнее, чем от тишины. Здесь нужен
 * администратор с полномочиями (Руководство, раздел 9 «Жалобы»).
 */
export const ESCALATIONS: { re: RegExp; reason: string }[] = [
  {
    re: /испортил|испорчен|повредил|поврежд|порвал|прожгл|полинял|облез|потерял[иа]?\s+(мо|на)|не\s+(та|те|тот)\s+(пара|вещ|сумк|обув)|брак/i,
    reason: "порча или потеря вещи",
  },
  {
    re: /верн(и|ите|уть)\s+деньг|возврат\s+денег|деньги\s+назад|компенсац|претензи|в\s+суд|юрист|роспотребнадзор|обман/i,
    reason: "деньги, претензия или юридический вопрос",
  },
  {
    re: /жалоб|ужасн|отвратительн|хамств|не\s+устро[иь]л|недовол/i,
    reason: "жалоба клиента",
  },
  {
    re: /отмен(а|ить|яю|яем)\s+(заказ|чистк|ремонт|курьер)|отказыва(юсь|емся)\s+от\s+(заказ|чистк|ремонт)/i,
    reason: "отмена заказа",
  },
];

/** Тема, на которой нужен человек, — или null, если тема обычная. */
export function needsHuman(text: string): string | null {
  for (const rule of ESCALATIONS) if (rule.re.test(text)) return rule.reason;
  return null;
}

/** Дежурный ещё ни разу не писал в этот диалог (по нему ставится приписка). */
export function isFirstDutyReply(messages: DutyMessage[]): boolean {
  return !messages.some((m) => m.direction === "OUT" && m.author === AI_AUTHOR);
}

/** На сколько сообщений максимум разбиваем ответ. */
const MAX_PARTS = 2;
/** Короче этого делить бессмысленно. */
const SPLIT_MIN_LEN = 180;

/**
 * Разбивка ответа на реплики, как пишет живой человек: абзац на восемь строк
 * в мессенджере читается как рассылка, два коротких сообщения — как разговор.
 */
export function splitReply(text: string): string[] {
  const clean = text.trim();
  if (clean.length < SPLIT_MIN_LEN) return [clean];
  const parts = clean
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) return [clean];
  const head = parts.slice(0, MAX_PARTS - 1);
  const tail = parts.slice(MAX_PARTS - 1).join("\n");
  return [...head, tail];
}

/** Пауза перед репликой: столько «печатал» бы человек, но не дольше 10 с. */
export function humanPause(text: string): number {
  return Math.min(10_000, 1_500 + text.length * 25);
}

/**
 * Решение по одному диалогу: писать ли ответ. `messages` — история по
 * возрастанию времени.
 */
export function dutyDecision(
  messages: DutyMessage[],
  cfg: AiDutySettings,
): { reply: boolean; reason: string } {
  if (cfg.mode === "off")
    return { reply: false, reason: "дежурство выключено" };
  const last = messages[messages.length - 1];
  if (!last) return { reply: false, reason: "пустой диалог" };
  if (last.direction !== "IN") return { reply: false, reason: "ждём клиента" };
  if (!last.text?.trim()) {
    // Фото и голосовые модель не видит — оценку по фото делает человек
    return { reply: false, reason: "вложение без текста — оставляем человеку" };
  }

  if (cfg.escalate) {
    const hard = needsHuman(last.text);
    if (hard) return { reply: false, reason: hard };
  }

  const outgoing = messages.filter((m) => m.direction === "OUT");
  if (cfg.mode === "first") {
    return outgoing.length > 0
      ? { reply: false, reason: "режим «первый ответ», уже отвечали" }
      : { reply: true, reason: "первое обращение" };
  }

  // Режим «ведёт переписку»: лимит считаем от последнего слова человека —
  // администратор вмешался, значит счётчик начинается заново.
  let byAi = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.direction !== "OUT") continue;
    if (m.author !== AI_AUTHOR) break;
    // Один ответ мог уйти двумя сообщениями подряд (splitReply) — это ОДИН ответ
    const prev = messages[i - 1];
    if (prev?.direction === "OUT" && prev.author === AI_AUTHOR) continue;
    byAi++;
  }
  if (byAi >= cfg.maxPerDialog) {
    return { reply: false, reason: `исчерпан лимит ${cfg.maxPerDialog}` };
  }
  return { reply: true, reason: `ответ ${byAi + 1} из ${cfg.maxPerDialog}` };
}

/** Режим и каналы позволяют дежурить (ключ модели проверяется отдельно). */
export function dutyConfigured(cfg: AiDutySettings): boolean {
  return cfg.mode !== "off" && cfg.channels.length > 0;
}
