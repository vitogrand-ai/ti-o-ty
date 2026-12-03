import { z } from "zod";

export const IT_CATEGORIES = {
  BUG: "Ошибка",
  IMPROVEMENT: "Доработка",
  IDEA: "Предложение",
  QUESTION: "Вопрос",
  ACCESS: "Доступ",
} as const;
export const IT_PRIORITIES = {
  NORMAL: "Не мешает работе",
  HIGH: "Мешает работе",
  BLOCKER: "Блокирует работу",
} as const;
export const IT_STATUSES = {
  NEW: "На проверке",
  NEEDS_INFO: "Нужно уточнение",
  QUEUED: "В очереди ИИ",
  RUNNING: "ИИ выполняет",
  PR_PENDING: "Готовим публикацию",
  REVIEW: "Проверьте результат",
  FAILED: "Не удалось выполнить",
  REJECTED: "Отклонена",
  DONE: "Решена",
} as const;
export type ItStatus = keyof typeof IT_STATUSES;
/**
 * Модели для «Передать ИИ». Список закрытый: API принимает только эти ключи,
 * исполнитель в GitHub получает провайдера и ID модели из CRM, а не из формы.
 * Сейчас включён Codex. ID модели задаёт IT_CODEX_MODEL на стороне исполнителя.
 * Новые модели добавляются в реестр вместе с настройкой их исполнителя.
 */
export const IT_AI_MODELS = {
  codex: {
    label: "OpenAI Codex",
    hint: "основной исполнитель",
    provider: "openai",
    model: "",
  },
} as const;
export type ItAiModel = keyof typeof IT_AI_MODELS;
export const IT_DEFAULT_AI_MODEL: ItAiModel = "codex";
/** Название модели запуска; у старых запусков модели нет — это был Codex. */
export function itAiModelLabel(key: string | null | undefined): string {
  return (
    IT_AI_MODELS[(key ?? IT_DEFAULT_AI_MODEL) as ItAiModel]?.label ??
    String(key)
  );
}
export const itTicketInput = z
  .object({
    title: z.string().trim().min(5).max(160),
    category: z.enum(["BUG", "IMPROVEMENT", "IDEA", "QUESTION", "ACCESS"]),
    section: z.string().trim().min(2).max(100),
    description: z.string().trim().min(10).max(12000),
    expectedResult: z.string().trim().max(4000).default(""),
    priority: z.enum(["NORMAL", "HIGH", "BLOCKER"]).default("NORMAL"),
    pagePath: z
      .string()
      .max(500)
      .regex(/^\/(?!\/)[^?#]*$/)
      .optional(),
  })
  .strict();
export const itLaunchInput = z
  .object({
    revision: z.number().int().positive(),
    task: z.string().trim().min(10).max(16000),
    model: z
      .enum(Object.keys(IT_AI_MODELS) as [ItAiModel, ...ItAiModel[]])
      .default(IT_DEFAULT_AI_MODEL),
  })
  .strict();
export const itDecisionInput = z
  .object({
    revision: z.number().int().positive(),
    status: z.enum(["NEW", "NEEDS_INFO", "REJECTED", "DONE"]),
    message: z.string().trim().min(5).max(4000),
  })
  .strict();
export const itCommentInput = z
  .object({
    text: z.string().trim().min(1).max(4000),
  })
  .strict();
export const itRunResultInput = z
  .object({
    executionId: z.string().regex(/^\d+$/).max(30),
    status: z.enum(["SUCCEEDED", "FAILED"]),
    summary: z.string().trim().min(1).max(20000),
    patch: z.string().max(1000000).default(""),
    checks: z
      .array(
        z
          .object({
            name: z.string().max(150),
            passed: z.boolean(),
            detail: z.string().max(2000),
          })
          .strict(),
      )
      .max(15)
      .default([]),
  })
  .strict();
export type ItTicketInput = z.infer<typeof itTicketInput>;
export interface ItAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}
export interface ItRun {
  reviewStatus: string | null;
  pullRequestUrl: string | null;
  id: string;
  status: string;
  task: string;
  model: string | null;
  revision: number;
  baseCommit: string;
  summary: string | null;
  patch: string | null;
  checks: { name: string; passed: boolean; detail: string }[];
  createdAt: string;
  finishedAt: string | null;
}
export interface ItTicket {
  id: string;
  number: number;
  title: string;
  category: keyof typeof IT_CATEGORIES;
  priority: keyof typeof IT_PRIORITIES;
  section: string;
  description: string;
  expectedResult: string;
  pagePath: string | null;
  status: ItStatus;
  revision: number;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
  author: { id: string; name: string };
  attachments: ItAttachment[];
  comments?: {
    id: string;
    text: string;
    createdAt: string;
    authorName: string;
  }[];
  runs?: ItRun[];
}

export const IT_MAX_IMAGES = 5;
export const IT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IT_ACTIVE_STATUSES: ItStatus[] = [
  "QUEUED",
  "RUNNING",
  "PR_PENDING",
];
export const IT_RUNNABLE_STATUSES: ItStatus[] = [
  "NEW",
  "NEEDS_INFO",
  "FAILED",
  "REVIEW",
];
