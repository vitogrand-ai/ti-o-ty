/**
 * Доработка 7 — общие схемы, справочники и чистая логика десяти модулей.
 *
 * Вынесено в отдельный файл намеренно: доработка не согласована с заказчиком,
 * и весь её общий код должен убираться одним движением (удалить файл и строку
 * `export * from "./dorabotka7"` в index.ts).
 *
 * Модули: автоуведомления, SMS, онлайн-касса (54-ФЗ), штрих-коды и этикетки,
 * склад расходников, зарплата мастеров, курьерская логистика, жалобы, PWA,
 * филиалы и обмен с 1С.
 *
 * Здесь только то, что нужно и бэкенду, и фронтенду. Работа с базой живёт в
 * `apps/api/src/lib/*`, экраны — в `apps/web/src/pages/*`.
 */
import { z } from "zod";
import { type Role, round2 } from "./index";

// ═══════════════════════════════════════════════════════════════════════════
//  Флаги модулей
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Ключи модулей доработки 7. Каждый включается отдельно в
 * «Настройки → Модули» и по умолчанию выключен: до согласования с заказчиком
 * ни один экран не появляется в меню, ни один роут не отвечает.
 */
export const FEATURE_KEYS = [
  "notify",
  "sms",
  "fiscal",
  "barcodes",
  "materials",
  "payroll",
  "delivery",
  "complaints",
  "pwa",
  "branches",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

/**
 * Состояние модулей. Каждое поле по умолчанию `false` — это и есть гарантия,
 * что новый код не влияет на работающую CRM, пока владелец не включит модуль.
 */
export const featureFlags = z.object({
  notify: z.boolean().default(false),
  sms: z.boolean().default(false),
  fiscal: z.boolean().default(false),
  barcodes: z.boolean().default(false),
  materials: z.boolean().default(false),
  payroll: z.boolean().default(false),
  delivery: z.boolean().default(false),
  complaints: z.boolean().default(false),
  pwa: z.boolean().default(false),
  branches: z.boolean().default(false),
});
export type FeatureFlags = z.infer<typeof featureFlags>;

/** Всё выключено — состояние по умолчанию и ответ при отсутствии настройки. */
export const FEATURE_DEFAULTS: FeatureFlags = featureFlags.parse({});

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  notify: "Автоуведомления клиенту",
  sms: "SMS-канал",
  fiscal: "Онлайн-касса (54-ФЗ)",
  barcodes: "Штрих-коды и этикетки",
  materials: "Склад расходников",
  payroll: "Зарплата и мотивация",
  delivery: "Курьерская доставка",
  complaints: "Жалобы и претензии",
  pwa: "Установка как приложение (PWA)",
  branches: "Филиалы и обмен с 1С",
};

export const FEATURE_HINTS: Record<FeatureKey, string> = {
  notify:
    "Клиент сам получает «заказ принят», «готов» и напоминание забрать — по каналу, где он уже писал.",
  sms: "Запасной канал для клиентов без мессенджеров. Нужен договор с оператором и ключи в окружении.",
  fiscal:
    "Чеки по оплатам уходят оператору фискальных данных. Без ключей работает в режиме черновика — наружу ничего не отправляется.",
  barcodes:
    "Этикетка на каждое изделие: печать листа и поиск заказа сканером в цехе.",
  materials:
    "Химия, краски и фурнитура: остатки, поступления, списание на заказ по нормам.",
  payroll:
    "Начисления мастерам: процент от работ, ставка за изделие, оклад и премии.",
  delivery:
    "Маршрут курьера на день: вывоз от клиента и доставка готового заказа.",
  complaints:
    "Учёт претензий и метрика «Жалобы» на дашборде: доля, срок решения, компенсации.",
  pwa: "CRM ставится на планшет приёмки и телефон мастера как обычное приложение.",
  branches:
    "Несколько точек приёма с раздельной выручкой плюс выгрузка для бухгалтерии в 1С.",
};

/**
 * Раздел меню → флаг, который его показывает. Роль решает, кому раздел
 * доступен (ROLE_ACCESS), флаг — существует ли он вообще.
 */
export const FEATURE_SECTIONS: Record<string, FeatureKey> = {
  materials: "materials",
  payroll: "payroll",
  delivery: "delivery",
  complaints: "complaints",
  fiscal: "fiscal",
};

/**
 * Виден ли раздел: и роль разрешает, и модуль включён.
 * Разделы вне доработки 7 флагом не ограничены.
 */
export function featureEnabled(
  section: string,
  flags: FeatureFlags = FEATURE_DEFAULTS,
): boolean {
  const key = FEATURE_SECTIONS[section];
  return key ? flags[key] : true;
}

// ═══════════════════════════════════════════════════════════════════════════
//  1. Автоуведомления клиенту
// ═══════════════════════════════════════════════════════════════════════════

/**
 * События, по которым клиенту уходит сообщение. Коды совпадают с полем
 * `NotifyLog.event`, поэтому переименовывать их нельзя — сломается защита от
 * повторной отправки по уже разосланным заказам.
 */
export const NOTIFY_EVENTS = [
  {
    code: "ORDER_ACCEPTED",
    label: "Заказ принят",
    hint: "Когда заказ дошёл до этапа приёмки изделия.",
  },
  {
    code: "ORDER_READY",
    label: "Заказ готов",
    hint: "Когда заказ переходит на этап выдачи.",
  },
  {
    code: "PICKUP_REMINDER",
    label: "Напоминание забрать",
    hint: "Если готовый заказ не забрали за указанное число дней.",
  },
  {
    code: "AFTER_ISSUE",
    label: "После выдачи",
    hint: "Через сутки после выдачи: спасибо и просьба об отзыве.",
  },
  {
    code: "DELIVERY_PLANNED",
    label: "Курьер выехал",
    hint: "Когда рейс курьера переходит в статус «в пути».",
  },
] as const;

export type NotifyEventCode = (typeof NOTIFY_EVENTS)[number]["code"];

export const NOTIFY_EVENT_CODES = NOTIFY_EVENTS.map(
  (e) => e.code,
) as NotifyEventCode[];

export const NOTIFY_EVENT_LABELS = Object.fromEntries(
  NOTIFY_EVENTS.map((e) => [e.code, e.label]),
) as Record<NotifyEventCode, string>;

/**
 * Подстановки в шаблонах. Ключ в фигурных скобках заменяется значением;
 * неизвестный ключ вычищается, чтобы клиенту не улетело «{остаток}».
 */
export const NOTIFY_VARS = [
  { key: "имя", hint: "Имя клиента" },
  { key: "номер", hint: "Номер заказа" },
  { key: "изделие", hint: "Наименование изделия" },
  { key: "сумма", hint: "Сумма заказа" },
  { key: "остаток", hint: "Сколько осталось доплатить" },
  { key: "готовность", hint: "Дата готовности" },
  { key: "ссылка", hint: "Ссылка на страницу заказа" },
  { key: "компания", hint: "Название компании" },
  { key: "телефон", hint: "Телефон компании" },
  { key: "отзыв", hint: "Ссылка на страницу отзывов" },
] as const;

/** Тексты по умолчанию — их видно и правят в «Настройках». */
export const NOTIFY_DEFAULT_TEXTS: Record<NotifyEventCode, string> = {
  ORDER_ACCEPTED:
    "{имя}, здравствуйте! Приняли ваш заказ №{номер} ({изделие}). " +
    "Планируем закончить {готовность}. Следить за заказом: {ссылка}",
  ORDER_READY:
    "{имя}, ваш заказ №{номер} готов! Можно забирать. " +
    "К оплате осталось: {остаток} ₽. Мы на связи: {телефон}",
  PICKUP_REMINDER:
    "{имя}, напоминаем: заказ №{номер} ждёт вас. " +
    "Забрать можно в рабочие часы, адрес и время — {ссылка}",
  AFTER_ISSUE:
    "{имя}, спасибо, что доверили нам {изделие}! " +
    "Если всё понравилось, оставьте, пожалуйста, отзыв: {отзыв}",
  DELIVERY_PLANNED:
    "{имя}, курьер выехал к вам с заказом №{номер}. " +
    "Будет на связи по телефону {телефон}",
};

/** Один шаблон: включён ли и что отправляем. */
export const notifyTemplate = z.object({
  enabled: z.boolean().default(false),
  text: z.string().max(800).default(""),
});
export type NotifyTemplate = z.infer<typeof notifyTemplate>;

/**
 * Настройки автоуведомлений (Setting['notify']).
 *
 * `enabled` — рубильник поверх флага модуля: флаг решает, существует ли
 * функция, а это переключатель для владельца «слать / не слать сейчас».
 */
export const notifySettings = z.object({
  enabled: z.boolean().default(false),
  /** Не беспокоить с этого часа (по времени бизнеса) */
  quietFrom: z.number().int().min(0).max(23).default(21),
  /** …и до этого. Сообщения из тихих часов уходят утром */
  quietTo: z.number().int().min(0).max(23).default(9),
  /** Через сколько дней напомнить о невыкупленном заказе */
  pickupReminderDays: z.number().int().min(1).max(90).default(3),
  /** Через сколько часов после выдачи просить отзыв */
  afterIssueHours: z.number().int().min(1).max(720).default(24),
  /**
   * Этап «заказ принят». Пусто — берём этап, с которого считается выручка
   * (у «Ти-О-Ту» это «Приёмка изделия»), чтобы настройка работала без
   * заполнения.
   */
  acceptedStageId: z.string().max(40).default(""),
  /** Этап «заказ готов». Пусто — ищем этап выдачи по названию. */
  readyStageId: z.string().max(40).default(""),
  /**
   * Порядок выбора канала. Берём первый, в котором клиент уже писал;
   * если ни одного нет — SMS (когда включён модуль SMS).
   */
  channelOrder: z
    .array(z.string().max(20))
    .max(10)
    .default(["TELEGRAM", "WHATSAPP", "VK", "MAX", "AVITO", "EMAIL", "SMS"]),
  templates: z.record(z.string(), notifyTemplate).default({}),
});
export type NotifySettings = z.infer<typeof notifySettings>;

export const NOTIFY_DEFAULTS: NotifySettings = notifySettings.parse({});

/** Шаблон события с учётом настроек и текста по умолчанию. */
export function notifyTemplateFor(
  event: NotifyEventCode,
  settings: NotifySettings = NOTIFY_DEFAULTS,
): NotifyTemplate {
  const saved = settings.templates[event];
  return {
    enabled: saved?.enabled ?? false,
    text: saved?.text?.trim() || NOTIFY_DEFAULT_TEXTS[event],
  };
}

/**
 * Подстановка значений в шаблон. Пустое значение и неизвестный ключ дают
 * пустую строку, лишние пробелы схлопываются — иначе в тексте остаются
 * «рваные» места вроде «осталось:  ₽».
 */
export function renderTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  return template
    .replace(/\{([а-яёa-z_]+)\}/gi, (_m, key: string) => {
      const value = vars[key.toLowerCase()];
      return value === null || value === undefined ? "" : String(value);
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Тихие часы: с 21:00 до 9:00 клиенту не пишем. Интервал может пересекать
 * полночь, поэтому две ветки сравнения.
 */
export function inQuietHours(
  hour: number,
  from = NOTIFY_DEFAULTS.quietFrom,
  to = NOTIFY_DEFAULTS.quietTo,
): boolean {
  if (from === to) return false; // тихих часов нет
  if (from < to) return hour >= from && hour < to;
  return hour >= from || hour < to; // интервал через полночь
}

// ═══════════════════════════════════════════════════════════════════════════
//  3. Онлайн-касса (54-ФЗ)
// ═══════════════════════════════════════════════════════════════════════════

/** Системы налогообложения в терминах ФНС (значения — как в API операторов). */
export const TAX_SYSTEMS = [
  { code: "osn", label: "ОСН" },
  { code: "usn_income", label: "УСН доход" },
  { code: "usn_income_outcome", label: "УСН доход-расход" },
  { code: "envd", label: "ЕНВД" },
  { code: "esn", label: "ЕСХН" },
  { code: "patent", label: "Патент" },
] as const;
export type TaxSystem = (typeof TAX_SYSTEMS)[number]["code"];

export const VAT_RATES = [
  { code: "none", label: "Без НДС" },
  { code: "vat0", label: "НДС 0%" },
  { code: "vat10", label: "НДС 10%" },
  { code: "vat20", label: "НДС 20%" },
] as const;
export type VatRate = (typeof VAT_RATES)[number]["code"];

/**
 * Параметры кассы (Setting['fiscal']).
 *
 * Провайдер `dryrun` — режим черновика: чек собирается и сохраняется, но
 * наружу не уходит. Это состояние по умолчанию, в нём модуль безопасно
 * показывать заказчику. Логин и пароль оператора живут в окружении, а не в
 * базе, — в настройках их намеренно нет.
 */
export const fiscalSettings = z.object({
  provider: z.enum(["dryrun", "atol"]).default("dryrun"),
  taxSystem: z
    .enum(TAX_SYSTEMS.map((t) => t.code) as [TaxSystem, ...TaxSystem[]])
    .default("usn_income"),
  vat: z
    .enum(VAT_RATES.map((v) => v.code) as [VatRate, ...VatRate[]])
    .default("none"),
  /** Email отправителя чека (требование операторов) */
  companyEmail: z.string().max(120).default(""),
  /** Место расчётов: адрес точки или сайт */
  paymentAddress: z.string().max(300).default(""),
  /** Пробивать чек сразу при внесении оплаты */
  autoOnPayment: z.boolean().default(false),
  /** Название позиции, когда чек пробивается на аванс */
  advanceName: z.string().max(120).default("Аванс за услуги химчистки"),
});
export type FiscalSettings = z.infer<typeof fiscalSettings>;

export const FISCAL_DEFAULTS: FiscalSettings = fiscalSettings.parse({});

export const FISCAL_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Черновик",
  PENDING: "Отправлен",
  DONE: "Фискализирован",
  ERROR: "Ошибка",
};

export const FISCAL_KIND_LABELS: Record<string, string> = {
  SELL: "Приход",
  SELL_REFUND: "Возврат прихода",
};

/** Позиция фискального чека */
export interface ReceiptItem {
  name: string;
  price: number;
  quantity: number;
  sum: number;
  vat: VatRate;
}

/**
 * Позиции чека по оплате.
 *
 * Оплата меньше суммы заказа — это аванс: по 54-ФЗ он пробивается одной
 * строкой, состав работ туда не попадает. Полная оплата — детализируем по
 * позициям заказа, но сумма строк обязана совпасть с суммой чека до копейки,
 * поэтому скидка разносится пропорционально, а остаток округления
 * добирает последняя строка.
 */
export function buildReceiptItems(params: {
  items: { name: string; quantity: number; lineTotal: number }[];
  /** Итог заказа со скидкой */
  dealAmount: number;
  /** Сумма конкретной оплаты, на которую пробиваем чек */
  paymentAmount: number;
  vat?: VatRate;
  advanceName?: string;
}): ReceiptItem[] {
  const {
    items,
    dealAmount,
    paymentAmount,
    vat = "none",
    advanceName = FISCAL_DEFAULTS.advanceName,
  } = params;

  const pay = round2(paymentAmount);
  if (pay <= 0) return [];

  const subtotal = round2(items.reduce((acc, i) => acc + i.lineTotal, 0));
  const partial = pay + 0.01 < round2(dealAmount);

  // Аванс либо нечего детализировать — одна строка на всю сумму оплаты
  if (partial || items.length === 0 || subtotal <= 0) {
    return [{ name: advanceName, price: pay, quantity: 1, sum: pay, vat }];
  }

  const factor = pay / subtotal;
  const out: ReceiptItem[] = items.map((i) => {
    const sum = round2(i.lineTotal * factor);
    const quantity = i.quantity > 0 ? i.quantity : 1;
    return {
      name: i.name,
      quantity,
      sum,
      price: round2(sum / quantity),
      vat,
    };
  });

  // Копейки округления — на последнюю позицию, чтобы итог сошёлся точно
  const diff = round2(pay - out.reduce((acc, i) => acc + i.sum, 0));
  if (diff !== 0 && out.length > 0) {
    const last = out[out.length - 1];
    last.sum = round2(last.sum + diff);
    last.price = round2(last.sum / last.quantity);
  }
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
//  4. Штрих-коды и этикетки
// ═══════════════════════════════════════════════════════════════════════════

/** Префикс штрих-кода изделия. Отличает наши коды от чужих при сканировании. */
export const BARCODE_PREFIX = "TIO";

/**
 * Код изделия: TIO<номер заказа, 6 цифр>-<позиция, 2 цифры>.
 * Человекочитаемый — приёмщик может ввести его руками, если сканер не считал.
 */
export function makeBarcode(dealNumber: number, position: number): string {
  const n = String(Math.max(0, Math.trunc(dealNumber))).padStart(6, "0");
  const p = String(Math.max(0, Math.trunc(position))).padStart(2, "0");
  return `${BARCODE_PREFIX}${n}-${p}`;
}

/** Разбор кода обратно в номер заказа и позицию. Чужой код даёт null. */
export function parseBarcode(
  raw: string,
): { dealNumber: number; position: number } | null {
  const m = /^TIO(\d{6})-(\d{2})$/.exec(raw.trim().toUpperCase());
  if (!m) return null;
  return { dealNumber: Number(m[1]), position: Number(m[2]) };
}

/**
 * Таблица шаблонов Code 128: для каждого значения 0…106 — ширины шести
 * элементов (у стоп-символа их семь), начиная с чёрной полосы.
 */
const CODE128_PATTERNS = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
  "2331112",
];

const CODE128_START_B = 104;
const CODE128_STOP = 106;

/**
 * Ширины полос штрих-кода Code 128 (набор B) для строки.
 *
 * Возвращает массив ширин в модулях: первый элемент — чёрная полоса, дальше
 * чередование. Рисование оставлено фронтенду (SVG), здесь только кодирование,
 * чтобы правило проверялось юнит-тестом без браузера.
 *
 * Набор B покрывает цифры, латиницу и знаки — наш формат кода в него входит.
 * Кириллица не кодируется: такой строкой функция бросает исключение.
 */
export function code128Widths(text: string): number[] {
  if (!text) throw new Error("Пустая строка не кодируется в штрих-код");

  const values: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 || code > 126) {
      throw new Error(
        `Символ «${ch}» не кодируется Code 128 (допустимы цифры, латиница и знаки)`,
      );
    }
    values.push(code - 32);
  }

  // Контрольная сумма: старт плюс значения с весами 1, 2, 3… по модулю 103
  let checksum = CODE128_START_B;
  values.forEach((v, i) => {
    checksum += v * (i + 1);
  });
  checksum %= 103;

  const sequence = [CODE128_START_B, ...values, checksum, CODE128_STOP];
  const widths: number[] = [];
  for (const value of sequence) {
    for (const digit of CODE128_PATTERNS[value]) widths.push(Number(digit));
  }
  return widths;
}

/** Размеры листа этикеток: сколько штук помещается на A4 в один ряд. */
export const LABEL_PER_ROW = 3;

// ═══════════════════════════════════════════════════════════════════════════
//  5. Склад расходников
// ═══════════════════════════════════════════════════════════════════════════

export const MATERIAL_UNITS = [
  "шт",
  "пара",
  "мл",
  "л",
  "г",
  "кг",
  "м",
  "уп",
] as const;

export const STOCK_MOVE_LABELS: Record<string, string> = {
  IN: "Поступление",
  OUT: "Списание",
  ADJUST: "Инвентаризация",
};

export const materialInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(160),
  sku: z.string().max(60).optional().or(z.literal("")),
  unit: z.string().min(1).max(20).default("шт"),
  minQuantity: z.coerce.number().min(0).max(1_000_000).default(0),
  price: z.coerce.number().min(0).max(10_000_000).default(0),
  note: z.string().max(500).optional().or(z.literal("")),
  active: z.boolean().default(true),
});
export type MaterialInput = z.infer<typeof materialInput>;

export const stockMoveInput = z.object({
  materialId: z.string().min(1, "Выберите расходник"),
  type: z.enum(["IN", "OUT", "ADJUST"]),
  /** Для IN/OUT — сколько пришло или ушло, для ADJUST — фактический остаток */
  quantity: z.coerce.number().min(0).max(1_000_000),
  price: z.coerce.number().min(0).max(10_000_000).optional(),
  dealId: z.string().optional().or(z.literal("")),
  note: z.string().max(500).optional().or(z.literal("")),
});
export type StockMoveInput = z.infer<typeof stockMoveInput>;

export const materialNormInput = z.object({
  productId: z.string().min(1, "Выберите услугу"),
  materialId: z.string().min(1, "Выберите расходник"),
  quantity: z.coerce
    .number()
    .gt(0, "Норма должна быть больше нуля")
    .max(100_000),
});
export type MaterialNormInput = z.infer<typeof materialNormInput>;

/**
 * Остаток после движения. Инвентаризация задаёт остаток напрямую, приход и
 * расход его меняют. Количества храним с тремя знаками: миллилитры химии.
 */
export function applyStockMove(
  current: number,
  type: "IN" | "OUT" | "ADJUST",
  quantity: number,
): number {
  const q = Math.round(quantity * 1000) / 1000;
  if (type === "ADJUST") return q;
  const next = type === "IN" ? current + q : current - q;
  return Math.round(next * 1000) / 1000;
}

/** Пора закупать: остаток опустился до порога. Нулевой порог не сигналит. */
export function isLowStock(quantity: number, minQuantity: number): boolean {
  return minQuantity > 0 && quantity <= minQuantity;
}

// ═══════════════════════════════════════════════════════════════════════════
//  6. Зарплата и мотивация
// ═══════════════════════════════════════════════════════════════════════════

export const PAYROLL_KINDS = [
  "PERCENT_WORK",
  "PER_ITEM",
  "SALARY",
  "BONUS",
] as const;
export type PayrollKind = (typeof PAYROLL_KINDS)[number];

export const PAYROLL_KIND_LABELS: Record<PayrollKind, string> = {
  PERCENT_WORK: "Процент от работ",
  PER_ITEM: "Ставка за изделие",
  SALARY: "Оклад за месяц",
  BONUS: "Премия / удержание",
};

export const PAYROLL_KIND_HINTS: Record<PayrollKind, string> = {
  PERCENT_WORK:
    "Процент от суммы заказа за вычетом того, что ушло стороннему цеху.",
  PER_ITEM: "Фиксированная сумма за каждое изделие в заказе.",
  SALARY: "Постоянная сумма за месяц, не зависит от заказов.",
  BONUS: "Разовая сумма руками. Отрицательное значение — удержание.",
};

export const PAYROLL_STATUS_LABELS: Record<string, string> = {
  ACCRUED: "Начислено",
  PAID: "Выплачено",
  CANCELED: "Отменено",
};

export const payrollRuleInput = z
  .object({
    userId: z.string().optional().or(z.literal("")),
    role: z.string().optional().or(z.literal("")),
    kind: z.enum(PAYROLL_KINDS).default("PERCENT_WORK"),
    value: z.coerce.number().min(-1_000_000).max(1_000_000),
    active: z.boolean().default(true),
    note: z.string().max(300).optional().or(z.literal("")),
  })
  .refine((v) => !!v.userId || !!v.role, {
    message: "Выберите сотрудника или роль",
    path: ["userId"],
  })
  .refine(
    (v) => v.kind !== "PERCENT_WORK" || (v.value >= 0 && v.value <= 100),
    {
      message: "Процент должен быть от 0 до 100",
      path: ["value"],
    },
  );
export type PayrollRuleInput = z.infer<typeof payrollRuleInput>;

export const payrollEntryInput = z.object({
  userId: z.string().min(1, "Выберите сотрудника"),
  dealId: z.string().optional().or(z.literal("")),
  period: z.string().regex(/^\d{4}-\d{2}$/, "Период в формате ГГГГ-ММ"),
  kind: z.enum(PAYROLL_KINDS).default("BONUS"),
  amount: z.coerce.number().min(-10_000_000).max(10_000_000),
  note: z.string().max(300).optional().or(z.literal("")),
});
export type PayrollEntryInput = z.infer<typeof payrollEntryInput>;

/**
 * База для процента мастера — сумма заказа за вычетом того, что ушло
 * стороннему цеху. Если работы делал не наш мастер, процент ему не начисляем:
 * иначе за чужую работу платим дважды.
 */
export function payrollBase(deal: {
  amount: number;
  contractorSum?: number | null;
  ownWorkshop?: boolean | null;
}): number {
  const contractor = deal.ownWorkshop ? 0 : (deal.contractorSum ?? 0);
  return Math.max(0, round2(deal.amount - contractor));
}

/**
 * Сумма начисления по правилу. Чистая функция: ей всё равно, откуда пришли
 * заказ и правило, — поэтому расчёт проверяется юнит-тестом без базы.
 */
export function accrualFor(
  rule: { kind: PayrollKind; value: number },
  ctx: { base: number; itemCount: number },
): number {
  switch (rule.kind) {
    case "PERCENT_WORK":
      return round2((ctx.base * rule.value) / 100);
    case "PER_ITEM":
      return round2(rule.value * Math.max(0, ctx.itemCount));
    default:
      return round2(rule.value);
  }
}

/**
 * Какое правило применить к сотруднику: личное перекрывает правило роли.
 * Среди одинаковых берём созданное позже — это последнее решение владельца.
 */
export function pickPayrollRule<
  T extends { userId?: string | null; role?: Role | null; active: boolean },
>(rules: T[], user: { id: string; role: Role }): T | undefined {
  const active = rules.filter((r) => r.active);
  return (
    active.find((r) => r.userId === user.id) ??
    active.find((r) => !r.userId && r.role === user.role)
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  7. Курьерская логистика
// ═══════════════════════════════════════════════════════════════════════════

export const DELIVERY_KINDS = ["PICKUP", "DELIVERY"] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

export const DELIVERY_KIND_LABELS: Record<DeliveryKind, string> = {
  PICKUP: "Вывоз от клиента",
  DELIVERY: "Доставка клиенту",
};

export const DELIVERY_STATUSES = [
  "NEW",
  "ASSIGNED",
  "EN_ROUTE",
  "DONE",
  "FAILED",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  NEW: "Без курьера",
  ASSIGNED: "Назначен",
  EN_ROUTE: "В пути",
  DONE: "Выполнен",
  FAILED: "Не состоялся",
};

/** Цвета статусов рейса — те же оттенки, что у «Светофора» цеха. */
export const DELIVERY_STATUS_COLORS: Record<DeliveryStatus, string> = {
  NEW: "#94a3b8",
  ASSIGNED: "#000CBF",
  EN_ROUTE: "#d97706",
  DONE: "#16a34a",
  FAILED: "#dc2626",
};

export const deliveryInput = z.object({
  dealId: z.string().min(1, "Выберите заказ"),
  kind: z.enum(DELIVERY_KINDS),
  courierId: z.string().optional().or(z.literal("")),
  address: z.string().max(300).optional().or(z.literal("")),
  contact: z.string().max(60).optional().or(z.literal("")),
  plannedAt: z.string().optional().or(z.literal("")),
  cost: z.coerce.number().min(0).max(1_000_000).optional(),
  note: z.string().max(500).optional().or(z.literal("")),
});
export type DeliveryInput = z.infer<typeof deliveryInput>;

export const deliveryStatusInput = z
  .object({
    status: z.enum(DELIVERY_STATUSES),
    failReason: z.string().max(300).optional().or(z.literal("")),
  })
  .refine((v) => v.status !== "FAILED" || !!v.failReason, {
    message: "Укажите, почему рейс не состоялся",
    path: ["failReason"],
  });
export type DeliveryStatusInput = z.infer<typeof deliveryStatusInput>;

export const deliveryReorderInput = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

/**
 * Допустимые переходы статуса рейса. Держим здесь, чтобы одинаково проверять
 * и в интерфейсе (что показать кнопкой), и на сервере (что вообще принять).
 */
export const DELIVERY_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  NEW: ["ASSIGNED", "FAILED"],
  ASSIGNED: ["EN_ROUTE", "NEW", "FAILED"],
  EN_ROUTE: ["DONE", "FAILED"],
  DONE: [],
  FAILED: ["NEW", "ASSIGNED"],
};

export function canChangeDeliveryStatus(
  from: DeliveryStatus,
  to: DeliveryStatus,
): boolean {
  return from === to || DELIVERY_TRANSITIONS[from].includes(to);
}

// ═══════════════════════════════════════════════════════════════════════════
//  8. Жалобы и претензии
// ═══════════════════════════════════════════════════════════════════════════

export const COMPLAINT_REASONS = [
  "Качество работ",
  "Срок исполнения",
  "Сервис и общение",
  "Порча изделия",
  "Утрата изделия",
  "Стоимость",
  "Доставка",
  "Другое",
] as const;

export const COMPLAINT_SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type ComplaintSeverity = (typeof COMPLAINT_SEVERITIES)[number];

export const COMPLAINT_SEVERITY_LABELS: Record<ComplaintSeverity, string> = {
  LOW: "Низкая",
  MEDIUM: "Средняя",
  HIGH: "Высокая",
};

export const COMPLAINT_SEVERITY_COLORS: Record<ComplaintSeverity, string> = {
  LOW: "#64748b",
  MEDIUM: "#d97706",
  HIGH: "#dc2626",
};

export const COMPLAINT_STATUSES = [
  "NEW",
  "IN_PROGRESS",
  "RESOLVED",
  "REJECTED",
] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  NEW: "Новая",
  IN_PROGRESS: "Разбираемся",
  RESOLVED: "Решена",
  REJECTED: "Отклонена",
};

/** Открытые жалобы — те, по которым решение ещё не принято. */
export const COMPLAINT_OPEN_STATUSES: ComplaintStatus[] = [
  "NEW",
  "IN_PROGRESS",
];

export const complaintInput = z.object({
  clientId: z.string().min(1, "Выберите клиента"),
  dealId: z.string().optional().or(z.literal("")),
  reason: z.string().min(2, "Укажите причину").max(120),
  text: z.string().min(3, "Опишите суть претензии").max(4000),
  severity: z.enum(COMPLAINT_SEVERITIES).default("MEDIUM"),
  assigneeId: z.string().optional().or(z.literal("")),
});
export type ComplaintInput = z.infer<typeof complaintInput>;

export const complaintUpdateInput = z
  .object({
    status: z.enum(COMPLAINT_STATUSES),
    resolution: z.string().max(4000).optional().or(z.literal("")),
    compensation: z.coerce.number().min(0).max(10_000_000).optional(),
    severity: z.enum(COMPLAINT_SEVERITIES).optional(),
    assigneeId: z.string().optional().or(z.literal("")),
  })
  .refine(
    (v) =>
      (v.status !== "RESOLVED" && v.status !== "REJECTED") || !!v.resolution,
    { message: "Напишите, чем закончился разбор", path: ["resolution"] },
  );
export type ComplaintUpdateInput = z.infer<typeof complaintUpdateInput>;

/**
 * Доля жалоб от числа заказов за период, в процентах. Ноль заказов — метрики
 * нет (null), а не ноль процентов: это разные вещи для дашборда.
 */
export function complaintRate(
  complaints: number,
  deals: number,
): number | null {
  if (deals <= 0) return null;
  return Math.round((complaints / deals) * 1000) / 10;
}

// ═══════════════════════════════════════════════════════════════════════════
//  10. Филиалы
// ═══════════════════════════════════════════════════════════════════════════

export const branchInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(160),
  code: z
    .string()
    .min(1, "Укажите код")
    .max(12)
    .regex(/^[A-Za-z0-9_-]+$/, "Только латиница, цифры, дефис и подчёркивание"),
  address: z.string().max(300).optional().or(z.literal("")),
  phone: z.string().max(40).optional().or(z.literal("")),
  active: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});
export type BranchInput = z.infer<typeof branchInput>;

/** Форматы выгрузки для бухгалтерии. */
export const EXCHANGE_FORMATS = [
  {
    code: "commerceml",
    label: "CommerceML (XML)",
    hint: "Стандартный обмен 1С: клиенты и документы реализации.",
  },
  {
    code: "csv",
    label: "Таблица CSV",
    hint: "Для ручной загрузки в 1С или проверки в Excel.",
  },
] as const;
export type ExchangeFormat = (typeof EXCHANGE_FORMATS)[number]["code"];
