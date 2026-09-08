/**
 * Разбор заявки из вебхука конструктора сайта (Tilda и аналоги).
 *
 * Названия полей задаёт владелец сайта в конструкторе, и они меняются от формы
 * к форме: где-то «phone», где-то «Телефон», где-то «tel». Поэтому известные
 * поля ищем по нескольким именам, а всё незнакомое складываем в комментарий —
 * лучше лишняя строка в заявке, чем потерянное пожелание клиента.
 *
 * Правило чистое и живёт отдельно от роутера (`routes/publicLead.ts`), чтобы
 * проверяться unit-тестами без базы: форматы чужих форм — как раз то, что
 * ломается молча.
 */

/** Поля заявки, общие для своей формы и вебхука конструктора. */
export interface SiteLead {
  name?: string;
  phone: string;
  comment?: string;
  /** Что за изделие: «белые кроссовки», «сумка Furla» */
  item?: string;
  /** Откуда пришла заявка: страница или название формы */
  page?: string;
}

/**
 * Поля, которые сами по себе и есть текст клиента: их печатаем как есть,
 * без подписи «имя_поля: …» — иначе получается «Комментарий: комментарий: …».
 */
const COMMENT_KEYS = [
  "comment",
  "комментарий",
  "message",
  "сообщение",
  "вопрос",
  "textarea",
] as const;

/** Служебные поля конструкторов: в комментарий их выносить незачем. */
const SERVICE_KEYS = new Set<string>([
  "formid",
  "formname",
  "tranid",
  "cookies",
  "test",
  "checkbox",
  "referer",
  "url",
  "page",
  "name",
  "имя",
  "phone",
  "tel",
  "телефон",
  "item",
  "изделие",
  ...COMMENT_KEYS,
]);

/** Первое непустое значение среди возможных названий поля. */
function pick(
  body: Record<string, string>,
  ...keys: string[]
): string | undefined {
  for (const k of keys) {
    const v = body[k]?.trim();
    if (v) return v;
  }
  return undefined;
}

/**
 * Разбор тела вебхука в нашу заявку. Возвращает null, если телефона нет:
 * это либо тестовый запрос из настроек конструктора, либо форма, звонить по
 * которой всё равно некуда.
 *
 * Ключи приводим к нижнему регистру: встречаются и «Phone», и «phone».
 */
export function mapFormLead(raw: Record<string, unknown>): SiteLead | null {
  const body: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") body[k.trim().toLowerCase()] = v;
  }

  const phone = pick(body, "phone", "tel", "телефон");
  if (!phone) return null;

  // Сначала то, что клиент написал сам, потом — прочие поля с подписями
  const parts: string[] = [];
  const own = pick(body, ...COMMENT_KEYS);
  if (own) parts.push(own);
  for (const [k, v] of Object.entries(body)) {
    if (SERVICE_KEYS.has(k) || k.startsWith("tildaspec")) continue;
    if (v.trim()) parts.push(`${k}: ${v.trim()}`);
  }

  // Название формы подсказывает, с какого блока сайта пришла заявка
  const form = pick(body, "formname", "tildaspec-formname");
  const from = pick(body, "referer", "url", "page");

  return {
    name: pick(body, "name", "имя"),
    phone,
    item: pick(body, "item", "изделие"),
    comment: parts.length ? parts.join("; ").slice(0, 1000) : undefined,
    page: [from, form].filter(Boolean).join(" · ").slice(0, 200) || undefined,
  };
}
