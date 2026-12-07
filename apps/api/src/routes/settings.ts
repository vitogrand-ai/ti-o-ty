import {
  SETTING_KEYS,
  companySettings,
  expenseCategoriesInput,
  fiscalSettings,
  lostReasonsInput,
  notifySettings,
  aiDutySettings,
} from "@crmbase/shared";
import { Hono } from "hono";
import type { z } from "zod";
import { requireAuth, requireManager, requireRole } from "../auth";
import { prisma } from "../db";

export const settings = new Hono();

settings.use("*", requireAuth);

// Схемы валидации по ключу настройки — что можно записать в каждый ключ.
const VALIDATORS: Record<string, z.ZodTypeAny> = {
  [SETTING_KEYS.company]: companySettings,
  [SETTING_KEYS.lostReasons]: lostReasonsInput,
  [SETTING_KEYS.expenseCategories]: expenseCategoriesInput,
  // Доработка 7. Флаги модулей сюда намеренно не попали: их переключает
  // отдельный роут /api/features, который сбрасывает кеш флагов. Через общий
  // PUT настроек их можно было бы записать в обход этого сброса.
  [SETTING_KEYS.notify]: notifySettings,
  [SETTING_KEYS.fiscal]: fiscalSettings,
  [SETTING_KEYS.aiDuty]: aiDutySettings,
};

// Чтение настроек как карты key→value (доступно управляющим ролям —
// причины отказа нужны менеджеру в карточке сделки).
settings.get("/", requireManager, async (c) => {
  const rows = await prisma.setting.findMany();
  const map: Record<string, unknown> = {};
  for (const r of rows) map[r.key] = r.value;
  return c.json(map);
});

/**
 * Ключи, которые правит и руководитель. Справочник статей расходов ведёт тот,
 * кто работает с «Финансами», — гонять за этим админа незачем. Остальные
 * настройки (реквизиты компании, причины отказа) остаются за админом.
 */
const DIRECTOR_KEYS = new Set<string>([SETTING_KEYS.expenseCategories]);

// Запись значения настройки — администратор (для части ключей и руководитель).
settings.put("/:key", requireRole("ADMIN", "DIRECTOR"), async (c) => {
  const key = c.req.param("key");
  const validator = VALIDATORS[key];
  if (!validator) return c.json({ error: "Неизвестная настройка" }, 400);

  const user = c.get("user");
  if (user.role !== "ADMIN" && !DIRECTOR_KEYS.has(key)) {
    return c.json({ error: "Недостаточно прав для этого действия" }, 403);
  }

  const parsed = validator.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    return c.json(
      { error: "Ошибка валидации", issues: parsed.error.issues },
      400,
    );
  }

  const saved = await prisma.setting.upsert({
    where: { key },
    create: { key, value: parsed.data },
    update: { value: parsed.data },
  });
  return c.json(saved.value);
});
