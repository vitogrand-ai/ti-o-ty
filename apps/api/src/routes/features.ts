/**
 * Флаги модулей доработки 7 (доступ к состоянию и переключение).
 *
 * Читать состояние может любой вошедший сотрудник: по нему фронтенд решает,
 * какие пункты меню вообще показывать. Переключать — только администратор:
 * включение модуля меняет то, что видят все, и должно оставаться сознательным
 * решением владельца, а не побочным эффектом чужой правки настроек.
 */
import { FEATURE_DEFAULTS, SETTING_KEYS, featureFlags } from "@crmbase/shared";
import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { invalidateFeatures, readFeatures } from "../lib/features";
import { log } from "../lib/log";

export const features = new Hono();

features.use("*", requireAuth);

/** Текущее состояние модулей. */
features.get("/", async (c) => c.json(await readFeatures()));

/**
 * Включение и выключение модулей.
 *
 * Принимаем частичный набор и накладываем его на текущее состояние: экран
 * настроек переключает по одному тумблеру, и присылать каждый раз все десять
 * флагов ему незачем. Кеш сбрасываем сразу, чтобы переключатель срабатывал
 * без ожидания истечения TTL.
 */
features.put("/", requireRole("ADMIN"), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const current = await readFeatures();
  const parsed = featureFlags.safeParse({ ...current, ...(body ?? {}) });
  if (!parsed.success) {
    return c.json(
      { error: "Ошибка валидации", issues: parsed.error.issues },
      400,
    );
  }

  await prisma.setting.upsert({
    where: { key: SETTING_KEYS.features },
    create: { key: SETTING_KEYS.features, value: parsed.data },
    update: { value: parsed.data },
  });
  invalidateFeatures();

  // Включение модуля — заметное событие: пишем в лог отдельной строкой,
  // чтобы по журналу было видно, когда и что открыли.
  const changed = Object.entries(parsed.data)
    .filter(([k, v]) => current[k as keyof typeof current] !== v)
    .map(([k, v]) => `${k}=${v ? "вкл" : "выкл"}`);
  if (changed.length > 0) {
    log("info", {
      event: "features.changed",
      user: c.get("user").name,
      changed,
    });
  }

  return c.json(parsed.data);
});

/** Сброс всех модулей в выключенное состояние — быстрый откат доработки. */
features.post("/reset", requireRole("ADMIN"), async (c) => {
  await prisma.setting.upsert({
    where: { key: SETTING_KEYS.features },
    create: { key: SETTING_KEYS.features, value: FEATURE_DEFAULTS },
    update: { value: FEATURE_DEFAULTS },
  });
  invalidateFeatures();
  log("info", { event: "features.reset", user: c.get("user").name });
  return c.json(FEATURE_DEFAULTS);
});
