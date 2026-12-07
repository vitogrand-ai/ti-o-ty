/**
 * ИИ-помощник в «Диалогах» (см. lib/assist).
 *
 * Черновик попадает в поле ввода администратора и НИЧЕГО не отправляет
 * клиенту. Доступ — как у самих «Диалогов».
 */
import { isOffHours } from "@crmbase/shared";
import { Hono } from "hono";
import { requireAuth, requireStaff } from "../auth";
import { dutyEnabled, readAiDuty } from "../lib/aiDuty";
import { assistConfigured, assistEngine, draftReply } from "../lib/assist";
import { isAuthError, providersReady } from "../lib/assistLlm";
import { log } from "../lib/log";

export const assist = new Hono();

assist.use("*", requireAuth, requireStaff);

/**
 * Настроен ли помощник (фронт по этому прячет кнопку ✨), какие ключи есть на
 * сервере и что сейчас с дежурством — чтобы «Настройки» не сверять с часами.
 */
assist.get("/status", async (c) => {
  const cfg = await readAiDuty();
  const configured = assistConfigured();
  return c.json({
    configured,
    providers: providersReady(),
    /** Кто на самом деле пишет (с учётом подмены на второго) */
    engine: configured ? await assistEngine() : null,
    duty: {
      mode: cfg.mode,
      enabled: dutyEnabled(cfg),
      onDuty: isOffHours(new Date(), cfg),
    },
  });
});

const NOT_CONFIGURED =
  "ИИ-помощник не настроен: задайте OPENROUTER_API_KEY или YANDEX_API_KEY в окружении API";
const KEY_REJECTED =
  "Ключ ИИ истёк или отозван — сообщите администратору (повтор не поможет)";

/** Черновик ответа клиенту — администратор правит и отправляет сам. */
assist.post("/draft/:conversationId", async (c) => {
  if (!assistConfigured()) return c.json({ error: NOT_CONFIGURED }, 503);
  const id = c.req.param("conversationId");
  try {
    return c.json({ text: await draftReply(id) });
  } catch (e) {
    log("error", { event: "assistDraft", conversationId: id, err: String(e) });
    return isAuthError(e)
      ? c.json({ error: KEY_REJECTED }, 503)
      : c.json(
          { error: "Не получилось собрать черновик — попробуйте ещё раз" },
          502,
        );
  }
});
