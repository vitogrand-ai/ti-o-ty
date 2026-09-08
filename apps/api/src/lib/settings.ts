/**
 * Чтение настроек из хранилища key→JSON (модель Setting) на стороне сервера.
 *
 * Карточка компании нужна не только экрану настроек: её показывает публичная
 * страница заказа и подставляет автоматика после выдачи (ссылка на отзывы).
 * Чтобы каждый такой вызов не повторял разбор и подстановку значений по
 * умолчанию, чтение живёт здесь.
 */
import {
  SETTING_KEYS,
  type CompanySettings,
  companySettings,
} from "@crmbase/shared";
import { prisma } from "../db";

/**
 * Карточка компании. Настройка может отсутствовать или устареть по составу
 * полей — в обоих случаях отдаём разобранное значение с умолчаниями, чтобы
 * публичная страница не падала из-за незаполненных настроек.
 */
export async function readCompany(): Promise<CompanySettings> {
  const row = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.company },
    select: { value: true },
  });
  const parsed = companySettings.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : companySettings.parse({});
}
