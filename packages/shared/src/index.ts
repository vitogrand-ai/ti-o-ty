/**
 * Общие схемы валидации и типы для бэкенда и фронтенда CRM Base.
 * Источник правды для форм (TanStack Form), валидации запросов (Hono + Zod)
 * и типизации ответов (TanStack Query).
 */
import { z } from "zod";

// ───────────────────────────── Роли ─────────────────────────────

export const Role = z.enum([
  "ADMIN",
  "DIRECTOR",
  "MANAGER",
  "EMPLOYEE",
  // Мастера цеха (доработка 6, п. 15): в CRM им нужен только «Цех»
  // со «Светофором» — ни денег, ни клиентской базы они не видят.
  "MASTER_CLEAN",
  "MASTER_PAINT",
  "MASTER_REPAIR",
  // Технолог: права как у мастера — только «Цех» со «Светофором»
  "TECHNOLOGIST",
  // Курьер (доработка 7): видит только свой маршрут доставки на сегодня
  "COURIER",
]);
export type Role = z.infer<typeof Role>;

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Администратор",
  DIRECTOR: "Руководитель",
  MANAGER: "Менеджер",
  EMPLOYEE: "Сотрудник",
  MASTER_CLEAN: "Мастер по химчистке",
  MASTER_PAINT: "Мастер по покраске",
  MASTER_REPAIR: "Мастер по ремонту",
  TECHNOLOGIST: "Технолог",
  COURIER: "Курьер",
};

/** Роли мастеров цеха — им открыт только раздел «Цех». */
export const MASTER_ROLES: Role[] = [
  "MASTER_CLEAN",
  "MASTER_PAINT",
  "MASTER_REPAIR",
  "TECHNOLOGIST",
];

/** Мастер ли это — короткая проверка для меню и guard'ов. */
export function isMaster(role?: Role): boolean {
  return !!role && MASTER_ROLES.includes(role);
}

/**
 * Курьер ли это (доработка 7). Как и мастеру, ему открыт ровно один раздел —
 * «Доставка» со своим маршрутом на день.
 */
export function isCourier(role?: Role): boolean {
  return role === "COURIER";
}

/** Краткое описание роли — что доступно */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  ADMIN: "Полный доступ, включая пользователей, настройки и журнал",
  DIRECTOR: "Всё, кроме управления пользователями; видит отчёты и журнал",
  MANAGER: "Сделки, клиенты, воронка, диалоги, каталог, задачи",
  EMPLOYEE: "Базовые разделы: сделки, клиенты, задачи, диалоги",
  MASTER_CLEAN: "Только «Цех» и «Светофор» по заказам в работе",
  MASTER_PAINT: "Только «Цех» и «Светофор» по заказам в работе",
  MASTER_REPAIR: "Только «Цех» и «Светофор» по заказам в работе",
  TECHNOLOGIST: "Только «Цех» и «Светофор» по заказам в работе",
  COURIER:
    "Только «Доставка»: свой маршрут на день, без денег и клиентской базы",
};

/**
 * Доступ к разделам по ролям. Источник правды для меню (фронтенд)
 * и проверок на API. Раздел доступен, если роль есть в списке.
 */
export const ROLE_ACCESS: Record<string, Role[]> = {
  itTickets: Role.options,
  help: Role.options,
  albums: ["ADMIN", "DIRECTOR", "MANAGER"],
  // Дашборд построен на /api/analytics (закрыт requireManager),
  // поэтому EMPLOYEE его не видит — вместо него стартовая страница «Задачи».
  dashboard: ["ADMIN", "DIRECTOR", "MANAGER"],
  // «Цех» со «Светофором» — единственный раздел, доступный мастерам
  workshop: [
    "ADMIN",
    "DIRECTOR",
    "MANAGER",
    "EMPLOYEE",
    "MASTER_CLEAN",
    "MASTER_PAINT",
    "MASTER_REPAIR",
    "TECHNOLOGIST",
  ],
  funnel: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  planner: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  deals: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  clients: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  tasks: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  inbox: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  products: ["ADMIN", "DIRECTOR", "MANAGER"],
  reports: ["ADMIN", "DIRECTOR", "MANAGER"],
  promotion: ["ADMIN", "DIRECTOR", "MANAGER"],
  // Партнёры: коллаборации и цеха — менеджер работает с ними каждый день
  partners: ["ADMIN", "DIRECTOR", "MANAGER"],
  // «Только админ» на эскизе заказчика: деньги видят владелец и руководитель
  finance: ["ADMIN", "DIRECTOR"],
  sources: ["ADMIN", "DIRECTOR"],
  settings: ["ADMIN", "DIRECTOR"],
  audit: ["ADMIN", "DIRECTOR"],
  users: ["ADMIN"],

  // ─── Доработка 7. Разделы видны, только когда включён их флаг ───
  // (проверка флага — отдельно от роли, см. FEATURE_SECTIONS ниже).
  /** Склад расходников: химия, краски, фурнитура */
  materials: ["ADMIN", "DIRECTOR", "MANAGER"],
  /** Зарплата и мотивация — деньги сотрудников, значит уровень «Финансов» */
  payroll: ["ADMIN", "DIRECTOR"],
  /** Доставка: маршруты курьеров. Курьеру это единственный раздел */
  delivery: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE", "COURIER"],
  /** Жалобы и претензии — работает с ними тот же, кто ведёт клиента */
  complaints: ["ADMIN", "DIRECTOR", "MANAGER", "EMPLOYEE"],
  /** Журнал фискальных чеков (54-ФЗ) */
  fiscal: ["ADMIN", "DIRECTOR"],
};

/** Проверка доступа роли к разделу */
export function canAccess(section: string, role?: Role): boolean {
  if (!role) return false;
  return ROLE_ACCESS[section]?.includes(role) ?? false;
}

// ───────────────────────────── Авторизация ─────────────────────────────

export const loginInput = z.object({
  email: z.string().email("Некорректный email"),
  password: z.string().min(1, "Введите пароль"),
});
export type LoginInput = z.infer<typeof loginInput>;

// ───────────────────────────── Пользователи ─────────────────────────────

export const userCreateInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(120),
  email: z.string().email("Некорректный email"),
  role: Role.default("MANAGER"),
  position: z.string().max(80).optional().or(z.literal("")),
  password: z.string().min(6, "Минимум 6 символов"),
});
export type UserCreateInput = z.infer<typeof userCreateInput>;

export const userUpdateInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(120),
  role: Role,
  position: z.string().max(80).optional().or(z.literal("")),
  active: z.boolean(),
  /** Пустая строка — пароль не меняется */
  password: z
    .string()
    .min(6, "Минимум 6 символов")
    .optional()
    .or(z.literal("")),
});
export type UserUpdateInput = z.infer<typeof userUpdateInput>;

// ───────────────────────────── Воронки и этапы ─────────────────────────────

/**
 * Тип этапа: OPEN — обычный рабочий этап; WON/LOST — финальные.
 * В каждой воронке ровно один WON и один LOST (создаются автоматически),
 * рабочие этапы настраиваются свободно.
 */
export const StageKind = z.enum(["OPEN", "WON", "LOST"]);
export type StageKind = z.infer<typeof StageKind>;

export const STAGE_KIND_LABELS: Record<StageKind, string> = {
  OPEN: "Рабочий",
  WON: "Успех",
  LOST: "Отказ",
};

export const pipelineInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(80),
});
export type PipelineInput = z.infer<typeof pipelineInput>;

export const stageInput = z.object({
  name: z.string().min(1, "Укажите название").max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Цвет в формате #rrggbb")
    .optional()
    .or(z.literal("")),
  /** С этого этапа заказ считается выручкой (в воронке он ровно один) */
  revenueStart: z.boolean().optional(),
  /** На этом этапе изделия лежат в цехе — включается «Светофор» */
  isWorkshop: z.boolean().optional(),
  /** Нецелевой этап («Неквал»): его сделки не считаются заявками */
  isJunk: z.boolean().optional(),
});
export type StageInput = z.infer<typeof stageInput>;

/** Изменение порядка рабочих этапов воронки */
export const stageReorderInput = z.object({
  ids: z.array(z.string().min(1)).min(1).max(50),
});

/** Типовые причины отказа (можно переопределить в настройках) */
export const LOST_REASONS = [
  "Дорого",
  "Выбрали конкурента",
  "Не устроили условия",
  "Передумал",
  "Ждун (не ответил / пропал)",
  "Неквал (нецелевой)",
  "не смогли выполнить",
  "Другое",
];

// ───────────────────────────── Категории ─────────────────────────────

export const categoryInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(80),
  slug: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "Только латиница в нижнем регистре, цифры и дефис"),
  description: z.string().max(500).optional().or(z.literal("")),
});
export type CategoryInput = z.infer<typeof categoryInput>;

// ───────────────────────────── Каталог (товары/услуги) ─────────────────────────────

export const ProductType = z.enum(["PRODUCT", "SERVICE"]);
export type ProductType = z.infer<typeof ProductType>;

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  PRODUCT: "Товар",
  SERVICE: "Услуга",
};

export const productInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(160),
  sku: z.string().max(40).optional().or(z.literal("")),
  type: ProductType.default("PRODUCT"),
  categoryId: z.string().optional().or(z.literal("")),
  description: z.string().max(1000).optional().or(z.literal("")),
  price: z.coerce.number().nonnegative("Цена не может быть отрицательной"),
  unit: z.string().max(20).optional().or(z.literal("")), // шт., час, м², услуга…
  active: z.boolean().default(true),
  imageUrl: z.string().url("Некорректный URL").optional().or(z.literal("")),
});
export type ProductInput = z.infer<typeof productInput>;

// ───────────────────────────── Источники ─────────────────────────────

export const leadSourceInput = z.object({
  name: z.string().min(2, "Минимум 2 символа").max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Цвет в формате #rrggbb")
    .optional()
    .or(z.literal("")),
});
export type LeadSourceInput = z.infer<typeof leadSourceInput>;

// ───────────────────────────── Клиенты ─────────────────────────────

export const clientInput = z.object({
  name: z.string().min(2, "Укажите имя клиента").max(200),
  phone: z.string().max(30).optional().or(z.literal("")),
  email: z.string().email("Некорректный email").optional().or(z.literal("")),
  company: z.string().max(200).optional().or(z.literal("")),
  inn: z.string().max(20).optional().or(z.literal("")),
  sourceId: z.string().optional().or(z.literal("")),
  notes: z.string().max(1000).optional().or(z.literal("")),
  /** Дата рождения — для подарочных баллов ко дню рождения */
  birthDate: z
    .preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.coerce.date(),
    )
    .optional(),
  /** Оценка NPS по шкале 0–10 (последний опрос) */
  npsScore: z
    .preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      z.coerce.number().int().min(0).max(10),
    )
    .optional(),
  /** Партнёр-источник: от кого пришёл клиент (кросс-маркетинг) */
  referrerId: z.string().optional().or(z.literal("")),
});
export type ClientInput = z.infer<typeof clientInput>;

// ───────────────────────────── Сделки ─────────────────────────────

export const dealItemInput = z.object({
  selfCleaned: z.boolean().optional(),
  repaired: z.boolean().optional(),
  painted: z.boolean().optional(),
  productId: z.string().min(1, "Выберите позицию каталога"),
  quantity: z.coerce
    .number()
    .positive("Количество должно быть больше нуля")
    .default(1),
  /** Если не задано — берётся текущая цена из каталога */
  price: z.coerce.number().nonnegative().optional(),
  /** Примечание к позиции (свободный текст) */
  note: z.string().max(300).optional().or(z.literal("")),
  // ─── Изделие позиции: у каждой строки заказа своё ───
  /** Наименование изделия («кроссовки») */
  itemName: z.string().max(200).optional().or(z.literal("")),
  /** Цвета изделия: одно или несколько значений палитры через запятую */
  itemColor: z.string().max(200).optional().or(z.literal("")),
  /** Бренд изделия в каноническом написании («Nike») */
  itemBrand: z.string().max(100).optional().or(z.literal("")),
});
export type DealItemInput = z.infer<typeof dealItemInput>;

/** Дата из формы: пустая строка → undefined, иначе парсим */
const optionalDate = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z.coerce.date().optional(),
);

// ─── Справочники полей заказа (химчистка/ремонт, как в Битрикс24 заказчика) ───
export const ITEM_CATEGORIES = [
  "Обувь",
  "Сумка",
  "Куртка",
  "Одежда",
  "Другое",
] as const;
export const WORK_CATEGORIES = [
  "Химчистка",
  "Ремонт",
  "Реставрация",
  "Покраска",
  "Комплекс",
] as const;
export const DELIVERY_TYPES = [
  "Офис",
  "Курьер",
  "Яндекс",
  "СДЭК",
  "Почта России",
  "Самовывоз",
] as const;
export const ORDER_PAYMENT_TYPES = [
  "Наличный",
  "Карта",
  "Перевод",
  "Счёт",
] as const;

/**
 * Тип оплаты заказа → метод платежа в кассе. Нужен, когда админ вписывает
 * оплату прямо в карточке заказа: платёж должен лечь в финансы с тем же
 * способом, что выбран в поле «Тип оплаты».
 */
export function paymentMethodFor(orderPaymentType?: string | null) {
  switch ((orderPaymentType ?? "").trim()) {
    case "Карта":
      return "CARD" as const;
    case "Перевод":
      return "TRANSFER" as const;
    case "Счёт":
      return "INVOICE" as const;
    default:
      return "CASH" as const;
  }
}

// ─── Автозаполнение изделия ───

/** Типовые изделия химчистки/ремонта — подсказки в поле «Изделие» */
export const ITEM_SUGGESTIONS = [
  "Кроссовки",
  "Кеды",
  "Ботинки",
  "Туфли",
  "Сапоги",
  "Ботильоны",
  "Угги",
  "Дутики",
  "Слипоны",
  "Лоферы",
  "Балетки",
  "Босоножки",
  "Сумка",
  "Рюкзак",
  "Клатч",
  "Чемодан",
  "Ремень",
  "Кошелёк",
  "Куртка кожаная",
  "Дублёнка",
  "Пуховик",
  "Пальто",
  "Перчатки",
] as const;

/**
 * Категория изделия по его названию: «кроссовки Nike» → «Обувь».
 *
 * Категорию никто не выбирает руками — её видно из самой вещи, а нужна она
 * отчётам (что чаще носят) и фильтрам. Ищем по корню слова, чтобы падежи и
 * уменьшительные («ботиночки», «сумочку») тоже попадали. Неизвестное изделие
 * оставляем без категории: лучше пусто, чем неверное «Другое».
 */
const ITEM_CATEGORY_ROOTS: [(typeof ITEM_CATEGORIES)[number], string[]][] = [
  [
    "Обувь",
    [
      "кроссов",
      "кед",
      "ботин",
      "ботильон",
      "туфл",
      "туфел",
      "сапог",
      "сапож",
      "угг",
      "дутик",
      "слипон",
      "лофер",
      "балет",
      "босоножк",
      "сандал",
      "мокасин",
      "тапоч",
      "валенк",
      "берц",
      "челси",
      "дерби",
      "оксфорд",
      "обув",
      "стельк",
      "подошв",
    ],
  ],
  [
    "Сумка",
    [
      "сумк",
      "сумочк",
      "рюкзак",
      "клатч",
      "чемодан",
      "кошел",
      "портмоне",
      "ремен",
      "барсетк",
      "портфел",
      "визитниц",
      "косметичк",
      "шоппер",
      "несессер",
      "чехол",
    ],
  ],
  [
    "Куртка",
    [
      "куртк",
      "курточ",
      "дублен",
      "пуховик",
      "пальто",
      "шуб",
      "парк",
      "ветровк",
      "плащ",
      "тулуп",
      "жилет",
    ],
  ],
  [
    "Одежда",
    [
      "джинс",
      "брюк",
      "плать",
      "рубашк",
      "футболк",
      "свитер",
      "костюм",
      "юбк",
      "худи",
      "шорт",
      "кофт",
      "пиджак",
      "перчатк",
      "шапк",
      "шарф",
      "кепк",
      "комбинезон",
      "толстовк",
    ],
  ],
];

export function itemCategoryFor(
  itemName: string | null | undefined,
): (typeof ITEM_CATEGORIES)[number] | null {
  const s = (itemName ?? "").toLowerCase().replace(/ё/g, "е").trim();
  if (!s) return null;
  for (const [category, roots] of ITEM_CATEGORY_ROOTS) {
    if (roots.some((r) => s.includes(r.replace(/ё/g, "е")))) return category;
  }
  return null;
}

// ─── Автозаполнение брендов ───

/**
 * Бренды в каноническом (английском) написании. Список закрывает основную массу
 * заказов химчистки обуви и сумок: спорт, масс-маркет, люкс.
 */
export const BRANDS = [
  "Nike",
  "Adidas",
  "Puma",
  "Reebok",
  "New Balance",
  "ASICS",
  "Converse",
  "Vans",
  "Salomon",
  "Merrell",
  "Columbia",
  "The North Face",
  "Timberland",
  "Dr. Martens",
  "UGG",
  "Crocs",
  "Skechers",
  "Under Armour",
  "Jordan",
  "Lacoste",
  "Tommy Hilfiger",
  "Calvin Klein",
  "Levi's",
  "Zara",
  "Massimo Dutti",
  "Mango",
  "H&M",
  "Ecco",
  "Geox",
  "Rieker",
  "Clarks",
  "Salamander",
  "Carlo Pazolini",
  "Gucci",
  "Louis Vuitton",
  "Prada",
  "Chanel",
  "Dior",
  "Hermès",
  "Versace",
  "Armani",
  "Balenciaga",
  "Valentino",
  "Saint Laurent",
  "Bottega Veneta",
  "Michael Kors",
  "Coach",
  "Furla",
  "Guess",
  "Burberry",
  "Fendi",
  "Loro Piana",
  "Golden Goose",
  "Moncler",
  "Stone Island",
  "Alexander McQueen",
] as const;

/**
 * Русские (и ошибочные) написания брендов → канон.
 * Ключи хранятся в нижнем регистре без пробелов и дефисов: сравнение идёт
 * по «схлопнутой» форме, поэтому «нью баланс», «ньюбаланс» и «Нью-Баланс»
 * распознаются одинаково.
 */
const BRAND_ALIASES: Record<string, string> = {
  найк: "Nike",
  найки: "Nike",
  найке: "Nike",
  адидас: "Adidas",
  адик: "Adidas",
  адидаз: "Adidas",
  пума: "Puma",
  рибок: "Reebok",
  ребок: "Reebok",
  рибук: "Reebok",
  ньюбаланс: "New Balance",
  нб: "New Balance",
  асикс: "ASICS",
  конверс: "Converse",
  конверсы: "Converse",
  ванс: "Vans",
  вансы: "Vans",
  саломон: "Salomon",
  соломон: "Salomon",
  мерелл: "Merrell",
  меррелл: "Merrell",
  коламбия: "Columbia",
  колумбия: "Columbia",
  тнф: "The North Face",
  норзфейс: "The North Face",
  нортфейс: "The North Face",
  тимберленд: "Timberland",
  тимберлэнд: "Timberland",
  тимбы: "Timberland",
  доктормартинс: "Dr. Martens",
  докторматенс: "Dr. Martens",
  мартинсы: "Dr. Martens",
  мартенсы: "Dr. Martens",
  угг: "UGG",
  угги: "UGG",
  кроксы: "Crocs",
  крокс: "Crocs",
  скетчерс: "Skechers",
  скечерс: "Skechers",
  андерармор: "Under Armour",
  джордан: "Jordan",
  джорданы: "Jordan",
  лакост: "Lacoste",
  лакоста: "Lacoste",
  томми: "Tommy Hilfiger",
  томмихилфигер: "Tommy Hilfiger",
  кельвинкляйн: "Calvin Klein",
  кальвинкляйн: "Calvin Klein",
  левис: "Levi's",
  левайс: "Levi's",
  зара: "Zara",
  массимодутти: "Massimo Dutti",
  манго: "Mango",
  эйчэндэм: "H&M",
  экко: "Ecco",
  эко: "Ecco",
  геокс: "Geox",
  рикер: "Rieker",
  рикеры: "Rieker",
  кларкс: "Clarks",
  саламандер: "Salamander",
  карлопазолини: "Carlo Pazolini",
  гуччи: "Gucci",
  гучи: "Gucci",
  луивиттон: "Louis Vuitton",
  луисвиттон: "Louis Vuitton",
  лв: "Louis Vuitton",
  прада: "Prada",
  шанель: "Chanel",
  диор: "Dior",
  эрмес: "Hermès",
  гермес: "Hermès",
  версаче: "Versace",
  версачи: "Versace",
  армани: "Armani",
  баленсиага: "Balenciaga",
  балансиага: "Balenciaga",
  валентино: "Valentino",
  сенлоран: "Saint Laurent",
  ивсенлоран: "Saint Laurent",
  боттегавенета: "Bottega Veneta",
  боттега: "Bottega Veneta",
  майклкорс: "Michael Kors",
  коуч: "Coach",
  фурла: "Furla",
  гесс: "Guess",
  гуесс: "Guess",
  бёрберри: "Burberry",
  барбери: "Burberry",
  фенди: "Fendi",
  лоропиана: "Loro Piana",
  голденгус: "Golden Goose",
  голденгуз: "Golden Goose",
  монклер: "Moncler",
  стоунайленд: "Stone Island",
  маккуин: "Alexander McQueen",
  александрмаккуин: "Alexander McQueen",
};

/** «Схлопнутая» форма для сравнения: нижний регистр без пробелов, дефисов и точек. */
const collapse = (s: string): string =>
  s.toLowerCase().replace(/[\s\-.'’]/g, "");

/**
 * Приводит бренд к каноническому написанию: «найк» → «Nike», «nike» → «Nike».
 * Возвращает null, если совпадений нет (бренд оставляем как ввёл пользователь).
 */
export function normalizeBrand(input: string): string | null {
  const key = collapse(input);
  if (!key) return null;
  const alias = BRAND_ALIASES[key];
  if (alias) return alias;
  const known = BRANDS.find((b) => collapse(b) === key);
  return known ?? null;
}

/**
 * Подсказки брендов по началу ввода — понимает и русский, и английский.
 * «най» и «nik» одинаково приведут к Nike.
 */
export function suggestBrands(input: string, limit = 6): string[] {
  const key = collapse(input);
  if (!key) return [];
  const hits = new Set<string>();
  for (const [alias, canon] of Object.entries(BRAND_ALIASES)) {
    if (alias.startsWith(key)) hits.add(canon);
  }
  for (const b of BRANDS) {
    if (collapse(b).startsWith(key)) hits.add(b);
  }
  return [...hits].slice(0, limit);
}

export const dealInput = z.object({
  /**
   * Название заказа. В форме поля нет (убрано по правкам заказчика) —
   * если пусто, сервер соберёт его из изделия и имени клиента.
   */
  title: z.string().max(200).optional().or(z.literal("")),
  clientId: z.string().min(1, "Выберите клиента"),
  /** Этап воронки; если не задан — первый этап воронки по умолчанию */
  stageId: z.string().optional().or(z.literal("")),
  sourceId: z.string().optional().or(z.literal("")),
  // Ответственный менеджер (для KPI по сотрудникам)
  ownerId: z.string().optional().or(z.literal("")),
  /**
   * Сумма сделки вручную. Если у сделки есть позиции каталога —
   * сумма считается на сервере из позиций и это поле игнорируется.
   */
  amount: z.coerce.number().nonnegative().default(0),
  discount: z.coerce.number().nonnegative().default(0),
  expectedCloseDate: optionalDate,
  notes: z.string().max(2000).optional().or(z.literal("")),
  items: z.array(dealItemInput).default([]),
  // ─── Поля заказа (изделие, доставка/выдача, оплата, готовность) ───
  itemName: z.string().max(200).optional().or(z.literal("")),
  itemCategory: z.string().max(100).optional().or(z.literal("")),
  workCategory: z.string().max(100).optional().or(z.literal("")),
  /** Цвета изделия: одно или несколько значений палитры через запятую */
  itemColor: z.string().max(200).optional().or(z.literal("")),
  /** Бренд изделия */
  itemBrand: z.string().max(100).optional().or(z.literal("")),
  deliveryAddress: z.string().max(500).optional().or(z.literal("")),
  deliveryType: z.string().max(100).optional().or(z.literal("")),
  /**
   * Стоимость доставки готового изделия клиенту. В сумму заказа не входит
   * (по правкам заказчика) — печатается отдельной строкой.
   */
  deliveryCost: z.coerce.number().nonnegative().optional(),
  /** Дата и время доставки готового изделия клиенту */
  deliveryAt: optionalDate,
  /** Дата и время вывоза: курьер забирает изделие у клиента */
  pickupAt: optionalDate,
  /** Стоимость вывоза курьером. В сумму заказа не входит */
  pickupCost: z.coerce.number().nonnegative().optional(),
  paymentType: z.string().max(100).optional().or(z.literal("")),
  readyAt: optionalDate,
  issueType: z.string().max(100).optional().or(z.literal("")),
  askReview: z.boolean().default(false),
  /**
   * Сколько по заказу уже оплачено. Это не поле сделки, а желаемый итог:
   * сервер доначисляет платёж на разницу с уже внесённым, поэтому повторное
   * сохранение карточки оплату не задваивает. Отсюда же берётся строка
   * «Оплачено» в квитанции.
   */
  paid: z.coerce.number().nonnegative().optional(),
  // ─── Подрядчик (цех) ───
  contractorName: z.string().max(200).optional().or(z.literal("")),
  contractorOrderNo: z.string().max(100).optional().or(z.literal("")),
  masterName: z.string().max(200).optional().or(z.literal("")),
  contractorSum: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().nonnegative().optional(),
  ),
  /** Работы выполняет свой цех */
  ownWorkshop: z.boolean().default(false),
  /** Цех из справочника партнёров */
  workshopId: z.string().optional().or(z.literal("")),
});
export type DealInput = z.infer<typeof dealInput>;

/** Перемещение сделки на другой этап (kanban / карточка) */
export const dealStageUpdate = z.object({
  stageId: z.string().min(1),
  lostReason: z.string().max(300).optional().or(z.literal("")),
});
export type DealStageUpdate = z.infer<typeof dealStageUpdate>;

/** Массовая смена этапа у выбранных сделок */
export const bulkStageInput = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  stageId: z.string().min(1),
});
export type BulkStageInput = z.infer<typeof bulkStageInput>;

// ───────────────────────────── Задачи ─────────────────────────────

export const taskInput = z.object({
  title: z.string().min(2, "Минимум 2 символа").max(200),
  dueDate: z.coerce.date().optional(),
  dealId: z.string().optional().or(z.literal("")),
  clientId: z.string().optional().or(z.literal("")),
  assigneeId: z.string().optional().or(z.literal("")),
});
export type TaskInput = z.infer<typeof taskInput>;

export const taskUpdate = z.object({
  title: z.string().min(2).max(200).optional(),
  dueDate: z.coerce.date().optional().nullable(),
  assigneeId: z.string().optional().or(z.literal("")),
  done: z.boolean().optional(),
});

// ───────────────────────────── Оплаты ─────────────────────────────

export const PAYMENT_METHODS = [
  "CASH",
  "CARD",
  "TRANSFER",
  "INVOICE",
  "QR",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod | "BONUS", string> = {
  BONUS: "Бонусы",
  QR: "QR / СБП",
  CASH: "Наличные",
  CARD: "Карта",
  TRANSFER: "Перевод",
  INVOICE: "Безнал (счёт)",
};

export const paymentInput = z.object({
  amount: z.coerce.number().positive("Сумма должна быть больше нуля"),
  method: z.enum(PAYMENT_METHODS).default("CASH"),
  note: z.string().max(300).optional().or(z.literal("")),
});
export type PaymentInput = z.infer<typeof paymentInput>;

// ───────────────────────────── Расходы ─────────────────────────────

/**
 * Справочник статей расходов «Ти-О-Ту» (доработка 6, п. 8) — список владельца.
 * Это подсказка для быстрого ввода: статью можно вписать и свою, а сам список
 * правится в «Финансах» и хранится в Setting под ключом expenseCategories.
 */
export const EXPENSE_CATEGORIES = [
  "Закупка косметики, расходников",
  "Зарплата Мастера по чистке",
  "Зарплата Мастера по покраске",
  "Зарплата Мастера по ремонту обуви",
  "Зарплата Администратора 1",
  "Зарплата Администратора 2",
  "Аренда помещения",
  "СРМ",
  "МАРКЕТИНГ СММ",
  "МАРКЕТИНГ Сайт-СЕО",
  "МАРКЕТИНГ Блогеры",
  "МАРКЕТИНГ Кросс-Маркетинг",
  "МАРКЕТИНГ Карты",
  "Коммунальные платежи",
  "Продукты, вода, хозрасходы",
  "Бухобслуживание",
  "Упаковочные материалы",
  "Курьер",
  "Связь, Интернет",
  "РКО (в тч эквайринг) (2%)",
  "Дополнительные расходы",
  "Налоги Патент",
] as const;

/** Пользовательский список статей расходов (настройки). */
export const expenseCategoriesInput = z
  .array(z.string().min(2).max(80))
  .max(100);

export const expenseInput = z.object({
  period: z.string().regex(/^\d{4}-\d{2}$/, "Формат периода: ГГГГ-ММ"),
  category: z.string().min(2, "Укажите статью").max(80),
  amount: z.coerce.number().positive("Сумма должна быть больше нуля"),
  note: z.string().max(300).optional().or(z.literal("")),
  // Источник привлечения для рекламного расхода (ROMI по каналам);
  // пустая строка — расход не привязан к источнику
  sourceId: z.string().optional().or(z.literal("")),
});
export type ExpenseInput = z.infer<typeof expenseInput>;

// ───────────────────────────── Фильтры/запросы ─────────────────────────────

export const dealListQuery = z.object({
  pipelineId: z.string().optional(),
  stageId: z.string().optional(),
  clientId: z.string().optional(),
  ownerId: z.string().optional(),
  search: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const analyticsQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

// ───────────────────────────── Лента общения ─────────────────────────────

export const InteractionType = z.enum(["CALL", "MESSAGE", "MEETING", "NOTE"]);
export type InteractionType = z.infer<typeof InteractionType>;

export const INTERACTION_LABELS: Record<InteractionType, string> = {
  CALL: "Звонок",
  MESSAGE: "Сообщение",
  MEETING: "Встреча",
  NOTE: "Заметка",
};

export const interactionInput = z.object({
  clientId: z.string().min(1),
  dealId: z.string().optional().or(z.literal("")),
  type: InteractionType.default("NOTE"),
  text: z.string().min(1, "Введите текст").max(2000),
});
export type InteractionInput = z.infer<typeof interactionInput>;

// ───────────────── Диалоги (омниканальный инбокс) ─────────────────

/** Канал общения. Реальные коннекторы подключаются модулями. */
export const ChannelType = z.enum([
  "TELEGRAM",
  "WHATSAPP",
  "INSTAGRAM",
  "AVITO",
  "VK",
  "MAX",
  "EMAIL",
  "CALL",
  "WEB", // форма на сайте
  "OTHER",
]);
export type ChannelType = z.infer<typeof ChannelType>;

export const CHANNEL_LABELS: Record<ChannelType, string> = {
  TELEGRAM: "Telegram",
  WHATSAPP: "WhatsApp",
  INSTAGRAM: "Instagram",
  AVITO: "Авито",
  VK: "ВКонтакте",
  MAX: "MAX",
  EMAIL: "Почта",
  CALL: "Звонки",
  WEB: "Сайт",
  OTHER: "Другое",
};

/** Цвет метки канала для UI */
export const CHANNEL_COLORS: Record<ChannelType, string> = {
  TELEGRAM: "#229ED9",
  WHATSAPP: "#25D366",
  INSTAGRAM: "#C13584",
  AVITO: "#97CF26",
  VK: "#0077FF",
  MAX: "#6D5AE6",
  EMAIL: "#E0991F",
  CALL: "#14B8A6",
  WEB: "#7C5CFC",
  OTHER: "#8A8A8A",
};

/**
 * Нормализованное входящее сообщение от провайдера/агрегатора.
 * Любой канал (агрегатор или собственный коннектор) шлёт POST в этом формате
 * на /api/inbox/webhook (защищён секретом, fail-closed).
 */
/** Вложение сообщения канала: фото или файл, который прислал клиент. */
export const messageAttachment = z.object({
  kind: z.enum(["image", "video", "file"]).default("file"),
  url: z.string().max(2000),
  name: z.string().max(200).optional(),
});
export type MessageAttachment = z.infer<typeof messageAttachment>;

export const inboxWebhookInput = z.object({
  channel: ChannelType,
  externalId: z.string().min(1), // chat id / телефон / ник контакта в канале
  contactName: z.string().max(200).optional(),
  contactHandle: z.string().max(200).optional(),
  text: z.string().max(8000).default(""),
  externalMessageId: z.string().optional(),
  /** Фото и файлы сообщения — их присылает клиент вместе с текстом */
  attachments: z.array(messageAttachment).max(20).optional(),
});
export type InboxWebhookInput = z.infer<typeof inboxWebhookInput>;

/** Исходящее сообщение оператора */
export const inboxSendInput = z.object({
  text: z.string().min(1, "Введите сообщение").max(8000),
});
export type InboxSendInput = z.infer<typeof inboxSendInput>;

/**
 * Тип входящего контакта. Канал определяется автоматически, а тип менеджер
 * проставляет вручную — чтобы партнёры, сотрудники и спам не попадали
 * в статистику конверсии лидов.
 */
export const LeadKind = z.enum([
  "LEAD", // потенциальный клиент (по умолчанию)
  "CLIENT", // действующий клиент
  "PARTNER", // партнёр / подрядчик
  "STAFF", // сотрудник
  "SPAM", // спам / ошибочный контакт
  "OTHER", // другое
]);
export type LeadKind = z.infer<typeof LeadKind>;

export const LEAD_KIND_LABELS: Record<LeadKind, string> = {
  LEAD: "Лид",
  CLIENT: "Клиент",
  PARTNER: "Партнёр",
  STAFF: "Сотрудник",
  SPAM: "Спам",
  OTHER: "Другое",
};

/** Стадия обработки входящего лида прямо на диалоге */
export const LeadStatus = z.enum([
  "NEW", // новый, не обработан
  "IN_PROGRESS", // в работе
  "WON", // успешно (стал заказом/сделкой)
  "LOST", // не получилось
]);
export type LeadStatus = z.infer<typeof LeadStatus>;

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: "Новый",
  IN_PROGRESS: "В работе",
  WON: "Успешно",
  LOST: "Отказ",
};

/** Правка полей лида на диалоге (всё опционально — меняем что прислали) */
export const inboxLeadInput = z.object({
  kind: LeadKind.optional(),
  leadStatus: LeadStatus.optional(),
  // Сумма заявки: число, либо null для очистки
  expectedAmount: z.coerce.number().nonnegative().nullable().optional(),
  lostReason: z.string().max(300).optional().or(z.literal("")),
  // Источник привлечения (ручное уточнение); пустая строка — снять источник
  sourceId: z.string().optional().or(z.literal("")),
});
export type InboxLeadInput = z.infer<typeof inboxLeadInput>;

/**
 * Отложить диалог: клиент просил вернуться позже.
 * null в дате — снять отсрочку («вернуть в работу сейчас»).
 */
export const inboxSnoozeInput = z.object({
  snoozeUntil: z.coerce.date().nullable(),
  snoozeNote: z.string().max(300).optional().or(z.literal("")),
});
export type InboxSnoozeInput = z.infer<typeof inboxSnoozeInput>;

/** Привязка диалога к клиенту */
export const inboxLinkInput = z.object({
  clientId: z.string().optional(),
  createClient: z.boolean().optional(),
});
export type InboxLinkInput = z.infer<typeof inboxLinkInput>;

// ───────────────────────────── Настройки ─────────────────────────────

/** Ключи настроек в хранилище key→JSON (модель Setting). */
export const SETTING_KEYS = {
  /** Название компании и реквизиты для шапки/документов */
  company: "company",
  /** Переопределённый список причин отказа */
  lostReasons: "lostReasons",
  /** Параметры программы лояльности «Клуб Ти-О-Ту» */
  loyalty: "loyalty",
  /** Справочник статей расходов для «Финансов» */
  expenseCategories: "expenseCategories",
  // ─── Доработка 7 ───
  /** Флаги модулей доработки 7 — все по умолчанию выключены */
  features: "features",
  /** Шаблоны и правила автоуведомлений клиенту */
  notify: "notify",
  /** Параметры онлайн-кассы (54-ФЗ): режим, СНО, ставка НДС */
  fiscal: "fiscal",
  /** ИИ-помощник и ИИ-дежурный: режим, часы, каналы, база знаний */
  aiDuty: "aiDuty",
} as const;

export const companySettings = z.object({
  paymentQrPayload: z.string().max(2000).default(""),
  name: z.string().max(200).default(""),
  /** Юридическое лицо для документов: «ИП Дерипаско Василий Евгеньевич» */
  legalName: z.string().max(200).default(""),
  phone: z.string().max(40).default(""),
  email: z.string().max(120).default(""),
  address: z.string().max(300).default(""),
  inn: z.string().max(20).default(""),
  /**
   * Ссылка на страницу отзывов (карточка в Яндекс.Картах, 2ГИС).
   * Подставляется в готовый текст просьбы об отзыве после выдачи заказа —
   * чтобы адрес не был зашит в коде и правился без деплоя.
   */
  reviewLink: z.string().max(300).default(""),
  /**
   * ID группы/чата Telegram, куда уходят фото изделий из карточки заказа.
   * Бот должен быть добавлен в группу. Пример: «-1001234567890».
   */
  telegramGroupChatId: z.string().max(64).default(""),
});
export type CompanySettings = z.infer<typeof companySettings>;

export const lostReasonsInput = z.array(z.string().min(1).max(120)).max(30);

// ───────────────────────── Деньги сделки (единый источник) ─────────────────────────
// Единственное место, где живёт математика суммы сделки. Не дублировать
// формулы в api/web — при правке правила суммы всё разъедется.

/** Округление денег до копеек (гасит float-хвосты). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Стоимость позиции = цена × количество. */
export function lineTotal(price: number, quantity: number): number {
  return round2(price * quantity);
}

/** Сумма позиций (по их lineTotal). */
export function subtotalOf(items: { lineTotal: number }[]): number {
  return round2(items.reduce((acc, i) => acc + i.lineTotal, 0));
}

/**
 * Сумма сделки: если есть позиции — из позиций минус скидка (не уходит
 * в минус), иначе — сумма, введённая вручную.
 *
 * Работа курьера (вывоз и доставка) в сумму заказа не входит — по правкам
 * заказчика её оплачивают отдельно, поэтому в итоге она не участвует, но
 * печатается отдельными строками в квитанции и на странице заказа.
 */
export function dealAmount(
  items: { lineTotal: number }[],
  discount: number,
  manualAmount: number,
): number {
  return items.length === 0
    ? round2(manualAmount)
    : round2(Math.max(0, subtotalOf(items) - discount));
}

/** Сумма внесённых оплат. */
export function paidTotal(payments: { amount: number }[]): number {
  return round2(payments.reduce((acc, p) => acc + p.amount, 0));
}

/** Остаток к оплате (не меньше нуля). */
export function dueTotal(amount: number, paid: number): number {
  return round2(Math.max(0, amount - paid));
}

// ───────────────────────────── Телефоны ─────────────────────────────

/**
 * Канонический вид телефона для сравнения (поиск дублей клиентов).
 * «+7 (999) 123-45-67», «8 999 123 45 67» и «9991234567» → «79991234567».
 * Не-российские/непонятные номера сводятся к цифрам как есть.
 * Возвращает null, если цифр нет. Хранится в Client.phoneNorm, отображаем
 * по-прежнему исходный phone — нормализация только для сопоставления.
 */
export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  // 8XXXXXXXXXX → 7XXXXXXXXXX (российская «восьмёрка»)
  if (digits.length === 11 && digits.startsWith("8"))
    return `7${digits.slice(1)}`;
  // XXXXXXXXXX (без кода страны) → 7XXXXXXXXXX
  if (digits.length === 10) return `7${digits}`;
  return digits;
}

/**
 * Единый формат телефона для отображения: «+7 (999) 123-45-67».
 * Российские номера (11 цифр, начинается с 7/8) разбиваются по маске,
 * остальные отдаём как есть — чтобы не портить международные.
 */
export function formatPhone(raw?: string | null): string {
  if (!raw) return "";
  const norm = normalizePhone(raw);
  if (!norm) return raw;
  if (norm.length === 11 && norm.startsWith("7")) {
    const d = norm.slice(1);
    return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8)}`;
  }
  return raw;
}

// ─────────────────────── Программа лояльности ───────────────────────
// «Клуб Ти-О-Ту»: кэшбэк по уровням вместо пожизненной скидки. Вся
// математика бонусов живёт здесь — в api/web формулы не дублировать.

/**
 * Уровни программы (порядок важен: от младшего к старшему).
 *
 * По решению владельца уровней два: базовые 5% всем и повышенный процент
 * тем, кто оставил в мастерской больше порога за всё время. Средний уровень
 * («Серебро») убран — лишняя ступень только запутывала админов.
 */
export const LOYALTY_LEVELS = ["START", "TITAN"] as const;
export type LoyaltyLevel = (typeof LOYALTY_LEVELS)[number];

/** Человеческие названия уровней для интерфейса. */
export const LOYALTY_LEVEL_LABELS: Record<LoyaltyLevel, string> = {
  START: "Базовый",
  TITAN: "Постоянный",
};

/** Параметры программы (хранятся в Setting под ключом loyalty). */
export const loyaltySettings = z.object({
  /** Программа включена */
  enabled: z.boolean().default(true),
  /**
   * Единая ставка кэшбэка, % (доработка 6, п. 6): «автоматом клиенту
   * присваивать бонусы с каждой покупки 5% от суммы заказа». Уровни как
   * механика начисления больше не используются — ставка одна для всех.
   */
  cashbackPct: z.number().min(0).max(100).default(5),
  /** Устаревшие ставки по уровням — оставлены для совместимости настроек */
  rates: z
    .object({
      START: z.number().min(0).max(100).default(5),
      TITAN: z.number().min(0).max(100).default(7),
    })
    .default({ START: 5, TITAN: 7 }),
  /** Пороги перехода по сумме оплат деньгами, ₽ */
  thresholds: z
    .object({
      TITAN: z.number().min(0).default(50000),
    })
    .default({ TITAN: 50000 }),
  /** Какую долю заказа можно закрыть бонусами, % */
  redeemCapPct: z.number().min(0).max(100).default(50),
  cleaningCategoryIds: z.array(z.string().min(1)).max(100).default([]),
  cleaningDiscountRule: z
    .enum(["PROPORTIONAL", "CLEAN_FIRST", "MANUAL"])
    .default("MANUAL"),
  /** Срок жизни начисленных бонусов, дней (полгода по требованию клиента) */
  ttlDays: z.number().int().min(1).default(180),
  /** Приветственные баллы по умолчанию и срок их жизни */
  welcomeBonus: z.number().int().min(0).default(500),
  /** Приветственные живут столько же, сколько обычные — полгода */
  welcomeTtlDays: z.number().int().min(1).default(180),
  /**
   * Быстрый выбор приветственных баллов при подключении клиента.
   * Админ жмёт готовую сумму или вписывает свою — см. loyaltyJoinInput.
   */
  welcomePresets: z
    .array(z.number().int().min(0))
    .max(8)
    .default([200, 300, 500, 1000]),
  /** Бонусы за оставленный отзыв (начисляет менеджер вручную) */
  reviewBonus: z.number().int().min(0).default(300),
  /** Подарок ко дню рождения */
  birthdayBonus: z.number().int().min(0).default(500),
  birthdayTtlDays: z.number().int().min(1).default(30),
  /**
   * Реферальная программа: пригласившему — бонусы после первого выданного
   * заказа приглашённого, приглашённому — скидка на первый заказ (а не баллы).
   */
  referralInviter: z.number().int().min(0).default(1000),
  referralInviteeDiscountPct: z.number().min(0).max(100).default(10),
  /**
   * За сколько дней предупреждать о сгорании. По требованию владельца
   * обязательно уведомление за месяц; за неделю оставили как «последний звонок».
   */
  expiryWarnDays: z.array(z.number().int().min(1)).max(5).default([30, 7]),
});
export type LoyaltySettings = z.infer<typeof loyaltySettings>;

/** Значения по умолчанию — когда в Setting ещё ничего не сохранено. */
export const LOYALTY_DEFAULTS: LoyaltySettings = loyaltySettings.parse({});

/** Уровень по сумме оплат деньгами за всё время (уровень не понижается). */
export function levelFor(
  lifetimeSpend: number,
  cfg: LoyaltySettings = LOYALTY_DEFAULTS,
): LoyaltyLevel {
  return lifetimeSpend >= cfg.thresholds.TITAN ? "TITAN" : "START";
}

/** Сколько ещё нужно потратить до следующего уровня (null — уже максимум). */
export function nextLevelProgress(
  lifetimeSpend: number,
  cfg: LoyaltySettings = LOYALTY_DEFAULTS,
): { next: LoyaltyLevel; left: number; pct: number } | null {
  if (levelFor(lifetimeSpend, cfg) === "TITAN") return null;
  const to = cfg.thresholds.TITAN;
  const left = round2(Math.max(0, to - lifetimeSpend));
  const pct = Math.min(
    100,
    Math.max(0, (lifetimeSpend / Math.max(1, to)) * 100),
  );
  return { next: "TITAN", left, pct: Math.round(pct) };
}

/**
 * Кэшбэк за заказ. База — только оплаченное деньгами: списанные бонусы
 * новых бонусов не приносят. Бонусы целые, округляем вниз.
 *
 * Ставка единая (`cashbackPct`) — уровень на неё больше не влияет, параметр
 * оставлен ради вызовов из старого кода и журналов.
 */
export function cashbackFor(
  paidMoney: number,
  _level?: LoyaltyLevel,
  cfg: LoyaltySettings = LOYALTY_DEFAULTS,
): number {
  if (!cfg.enabled || paidMoney <= 0) return 0;
  return Math.floor((paidMoney * cfg.cashbackPct) / 100);
}

/** Максимум к списанию: не больше баланса и не больше доли от суммы заказа. */
export function maxRedeem(
  dealAmount: number,
  balance: number,
  cfg: LoyaltySettings = LOYALTY_DEFAULTS,
): number {
  if (!cfg.enabled) return 0;
  const cap = Math.floor((Math.max(0, dealAmount) * cfg.redeemCapPct) / 100);
  return Math.max(0, Math.min(Math.floor(balance), cap));
}

/**
 * Скидка приглашённому другу: процент от суммы позиций заказа.
 * Скидка в сделке хранится в рублях, поэтому считаем её здесь, а не в UI.
 */
export function inviteDiscountFor(
  subtotal: number,
  pct: number,
  cfg: LoyaltySettings = LOYALTY_DEFAULTS,
): number {
  if (!cfg.enabled || pct <= 0 || subtotal <= 0) return 0;
  return round2((subtotal * Math.min(100, pct)) / 100);
}

/** Дата сгорания партии бонусов от момента начисления. */
export function expiryFrom(from: Date, ttlDays: number): Date {
  return new Date(from.getTime() + ttlDays * 86400000);
}

/** Персональный промокод участника: TIO-XXXX (без похожих символов). */
export function makeReferralCode(rand: () => number = Math.random): string {
  const alphabet = "ACEFHKLMNPRTUVWXY3479";
  let code = "";
  for (let i = 0; i < 4; i++)
    code += alphabet[Math.floor(rand() * alphabet.length)];
  return `TIO-${code}`;
}

// ───────────────────────────── NPS ─────────────────────────────
// Индекс потребительской лояльности: доля промоутеров минус доля критиков.

/** Категория ответа по шкале 0–10. */
export type NpsGroup = "critic" | "neutral" | "promoter";

export function npsGroup(score: number): NpsGroup {
  if (score >= 9) return "promoter";
  if (score >= 7) return "neutral";
  return "critic";
}

/**
 * NPS по набору оценок: % промоутеров (9–10) − % критиков (0–6).
 * Нейтралы (7–8) в расчёт не идут. Результат — целое от −100 до 100.
 * Пустой набор даёт null (метрики ещё нет).
 */
export function npsScore(scores: number[]): number | null {
  const valid = scores.filter((s) => Number.isFinite(s) && s >= 0 && s <= 10);
  if (valid.length === 0) return null;
  const promoters = valid.filter((s) => s >= 9).length;
  const critics = valid.filter((s) => s <= 6).length;
  return Math.round(((promoters - critics) / valid.length) * 100);
}

/** Разбивка ответов по группам — для подписи под метрикой. */
export function npsBreakdown(scores: number[]): {
  promoters: number;
  neutrals: number;
  critics: number;
  total: number;
} {
  const valid = scores.filter((s) => Number.isFinite(s) && s >= 0 && s <= 10);
  return {
    promoters: valid.filter((s) => s >= 9).length,
    neutrals: valid.filter((s) => s >= 7 && s <= 8).length,
    critics: valid.filter((s) => s <= 6).length,
    total: valid.length,
  };
}

// ───────────────────────────── Партнёры ─────────────────────────────
// Коллаборации (обмен клиентами) и цеха-подрядчики, включая свой цех.

export const PARTNER_KINDS = ["COLLAB", "WORKSHOP"] as const;
export const partnerKind = z.enum(PARTNER_KINDS);
export type PartnerKind = z.infer<typeof partnerKind>;

export const PARTNER_KIND_LABELS: Record<PartnerKind, string> = {
  COLLAB: "Коллаборация",
  WORKSHOP: "Цех",
};

export const partnerInput = z.object({
  name: z.string().min(2, "Укажите название партнёра").max(200),
  kind: partnerKind.default("COLLAB"),
  /** Свой цех — работы выполняем сами */
  isOwn: z.boolean().default(false),
  contact: z.string().max(200).optional().or(z.literal("")),
  phone: z.string().max(30).optional().or(z.literal("")),
  email: z.string().email("Некорректный email").optional().or(z.literal("")),
  address: z.string().max(300).optional().or(z.literal("")),
  /** Промокод для отслеживания кросс-маркетинга */
  promoCode: z.string().max(40).optional().or(z.literal("")),
  notes: z.string().max(1000).optional().or(z.literal("")),
  active: z.boolean().default(true),
});
export type PartnerInput = z.infer<typeof partnerInput>;

// ─────────────────── Операции программы лояльности ───────────────────

/** Вступление клиента в программу (начисляет приветственные баллы). */
export const loyaltyJoinInput = z.object({
  clientId: z.string().min(1, "Выберите клиента"),
  /** Промокод пригласившего участника или партнёра */
  referralCode: z.string().max(40).optional().or(z.literal("")),
  /**
   * Телефон того, кто привёл клиента. Основной способ: админ спрашивает
   * номер при первом визите и вписывает его прямо при подключении —
   * пригласившему уходят бонусы, клиенту достаётся скидка на первый заказ.
   */
  inviterPhone: z.string().max(40).optional().or(z.literal("")),
  /**
   * Приветственные баллы этому клиенту: пресет или своя сумма.
   * Не указано — берём значение из настроек программы.
   */
  welcomeBonus: z.coerce.number().int().min(0).max(100_000).optional(),
});
export type LoyaltyJoinInput = z.infer<typeof loyaltyJoinInput>;

/** Начисление бонусов за оставленный отзыв. */
export const loyaltyReviewInput = z.object({
  clientId: z.string().min(1, "Выберите клиента"),
  /** Сумма начисления; не указана — из настроек (reviewBonus) */
  amount: z.coerce.number().int().min(1).max(100_000).optional(),
  /** Где оставлен отзыв — попадает в журнал операций */
  note: z.string().max(300).optional(),
});
export type LoyaltyReviewInput = z.infer<typeof loyaltyReviewInput>;

/**
 * Привязка пригласившего по номеру телефона (доработка 6, п. 6):
 * админ вписывает в карточку клиента телефон друга, который его привёл, —
 * другу сразу начисляются реферальные бонусы, а клиенту достаётся скидка
 * на первый заказ.
 */
export const loyaltyReferralInput = z.object({
  clientId: z.string().min(1),
  phone: z.string().min(5, "Укажите телефон друга").max(40),
});
export type LoyaltyReferralInput = z.infer<typeof loyaltyReferralInput>;

/** Списание бонусов в счёт оплаты заказа. */
export const loyaltyRedeemInput = z.object({
  dealId: z.string().min(1, "Выберите заказ"),
  amount: z.coerce.number().int().positive("Сумма списания больше нуля"),
  cleaningBase: z.number().finite().min(0).optional(),
});
export type LoyaltyRedeemInput = z.infer<typeof loyaltyRedeemInput>;

/** Ручная корректировка баланса (только руководство). */
export const loyaltyAdjustInput = z.object({
  clientId: z.string().min(1, "Выберите клиента"),
  amount: z.coerce
    .number()
    .int()
    .refine((v) => v !== 0, "Укажите ненулевую сумму"),
  note: z.string().min(2, "Укажите причину").max(300),
});
export type LoyaltyAdjustInput = z.infer<typeof loyaltyAdjustInput>;

/** Оценка NPS от клиента. */
export const npsInput = z.object({
  clientId: z.string().min(1, "Выберите клиента"),
  score: z.coerce.number().int().min(0).max(10),
});
export type NpsInput = z.infer<typeof npsInput>;

// ───────────────────── Справочники формы заказа ─────────────────────

/** Тип выдачи готового заказа (по правкам заказчика добавлен Яндекс). */
export const ISSUE_TYPES = [
  "Офис",
  "Курьер",
  "Яндекс",
  "СДЭК",
  "Почта России",
  "Самовывоз",
] as const;

/**
 * Палитра цветов изделия: основные, смешанные и «свой цвет» — по правкам
 * заказчика набор фиксированный, но вручную вписать тоже можно.
 */
export const ITEM_COLORS = [
  { name: "Чёрный", hex: "#111111" },
  { name: "Белый", hex: "#FFFFFF" },
  { name: "Серый", hex: "#9AA0A6" },
  { name: "Бежевый", hex: "#E8D3B0" },
  { name: "Коричневый", hex: "#6B4423" },
  { name: "Рыжий", hex: "#C2703D" },
  { name: "Красный", hex: "#D22B2B" },
  { name: "Бордовый", hex: "#7B1E3A" },
  { name: "Розовый", hex: "#E79BB4" },
  { name: "Оранжевый", hex: "#F08A24" },
  { name: "Жёлтый", hex: "#F2C230" },
  { name: "Зелёный", hex: "#3E8E5A" },
  { name: "Хаки", hex: "#6E7B4B" },
  { name: "Голубой", hex: "#6FB2E0" },
  { name: "Синий", hex: "#2A4BA0" },
  { name: "Тёмно-синий", hex: "#1B2A5B" },
  { name: "Фиолетовый", hex: "#6D4A9E" },
  { name: "Серебристый", hex: "#C9CDD2" },
  { name: "Золотистый", hex: "#C9A227" },
  { name: "Мультиколор", hex: "" },
] as const;

// ───────────────────────── Светофор цеха ─────────────────────────
// Доработка 6, пп. 13-14: у каждого изделия заказа в цехе свой кружок —
// по нему на любом этапе видно, где вещь физически находится.

export const WORKSHOP_STATUSES = [
  { code: "GRAY", name: "Серый", hex: "#9AA0A6", stage: "Грязная зона" },
  { code: "RED", name: "Красный", hex: "#D22B2B", stage: "Мойка" },
  { code: "YELLOW", name: "Жёлтый", hex: "#F2C230", stage: "Сушка" },
  { code: "WHITE", name: "Белый", hex: "#FFFFFF", stage: "Покраска" },
  { code: "GREEN", name: "Зелёный", hex: "#3E8E5A", stage: "Финиш" },
] as const;

export type WorkshopStatusCode = (typeof WORKSHOP_STATUSES)[number]["code"];

/** Код по умолчанию: изделие только приняли — «грязная зона». */
export const WORKSHOP_DEFAULT_STATUS: WorkshopStatusCode = "GRAY";

export const workshopStatusCode = z.enum([
  "GRAY",
  "RED",
  "YELLOW",
  "WHITE",
  "GREEN",
]);

/** Описание статуса по коду (неизвестный код — «серый»). */
export function workshopStatus(code?: string | null) {
  return WORKSHOP_STATUSES.find((s) => s.code === code) ?? WORKSHOP_STATUSES[0];
}

/** Состояние одного изделия в цехе. */
export const workshopItemState = z.object({
  /** Подпись изделия — та же, что у фото: «Кроссовки, Nike, Чёрный» */
  label: z.string().max(200),
  status: workshopStatusCode.default("GRAY"),
  /** Комментарий мастера по изделию */
  note: z.string().max(1000).default(""),
});
export type WorkshopItemState = z.infer<typeof workshopItemState>;

/** Тело PATCH /deals/:id/workshop — состояние светофора заказа целиком. */
export const workshopPatchInput = z.object({
  items: z.array(workshopItemState).max(50),
});
export type WorkshopPatchInput = z.infer<typeof workshopPatchInput>;

/** Готовые размеры скидки для быстрого выбора в форме заказа. */
export const DISCOUNT_PRESETS = [0, 5, 10, 15, 20, 25, 30] as const;

// ───────────────────────── Заявки с сайта ─────────────────────────

/**
 * Заявка с формы на сайте ti-o-ty.ru.
 *
 * Поле `company` — honeypot: в вёрстке оно скрыто, человек его не заполняет,
 * а бот заполняет всё подряд. Заявку с непустым `company` принимаем «успешно»
 * и молча выбрасываем, чтобы бот не подбирал обход.
 */
export const siteLeadInput = z.object({
  name: z.string().max(120).optional().or(z.literal("")),
  phone: z.string().min(5, "Укажите телефон").max(40),
  comment: z.string().max(1000).optional().or(z.literal("")),
  /** Что за изделие: «белые кроссовки», «сумка Furla» */
  item: z.string().max(200).optional().or(z.literal("")),
  /** Откуда пришла заявка: страница или название формы */
  page: z.string().max(200).optional().or(z.literal("")),
  company: z.string().max(200).optional().or(z.literal("")), // honeypot
});
export type SiteLeadInput = z.infer<typeof siteLeadInput>;

/** Название источника привлечения, под которым учитываем заявки с сайта. */
export const SITE_SOURCE_NAME = "Сайт";

// ─────────────────── Публичная страница заказа ───────────────────

/**
 * Телефон в виде, пригодном для `href="tel:"` — только плюс и цифры.
 * Пробелы и скобки часть мобильных браузеров понимает неверно.
 */
export function telHref(raw?: string | null): string {
  if (!raw) return "";
  const digits = raw.replace(/[^\d+]/g, "");
  return digits.startsWith("+") ? digits : `+${digits}`;
}

/**
 * Что происходит с заказом — словами для клиента.
 *
 * Названия этапов настраиваются в UI, поэтому подсказку ищем по названию
 * (стандартная воронка химчистки), а для переименованных этапов и чужих
 * воронок падаем на общую формулировку по типу этапа. Клиент не должен видеть
 * внутреннюю кухню вроде «Цех» без объяснения, что это значит для его вещи.
 */
export const CLIENT_STAGE_HINTS: Record<string, string> = {
  "Новый заказ": "Заявка принята — менеджер свяжется с вами и уточнит детали.",
  "Оценка работ":
    "Оцениваем объём работ и стоимость. Как только посчитаем — сообщим.",
  "Приёмка изделия":
    "Ждём изделие: привезите его в приём или вызовите курьера.",
  Цех: "Изделие в работе у мастера. Как только будет готово — напишем.",
  "Выдача заказа": "Заказ готов! Можно забирать или заказать доставку.",
};

/** Подсказка о состоянии заказа для клиента (см. CLIENT_STAGE_HINTS). */
export function clientStageHint(
  stageName: string,
  kind: StageKind = "OPEN",
): string {
  const known = CLIENT_STAGE_HINTS[stageName.trim()];
  if (known) return known;
  if (kind === "WON")
    return "Заказ выполнен и выдан. Спасибо, что выбрали нас!";
  if (kind === "LOST") return "Заказ закрыт. Если это ошибка — напишите нам.";
  return "Заказ в работе. Менеджер держит его на контроле.";
}

// ═══════════════════════════════════════════════════════════════════════════
//  Доработка 7 (не согласована с заказчиком)
//
//  Схемы, справочники и чистая логика десяти модулей вынесены в отдельный
//  файл: откат общей части — удалить `dorabotka7.ts` и строку ниже.
//  Реэкспорт стоит в конце файла намеренно — модуль пользуется round2 отсюда.
// ═══════════════════════════════════════════════════════════════════════════
export * from "./dorabotka7";

export * from "./customerCare";
export * from "./itTickets";
export * from "./aiAssist";
