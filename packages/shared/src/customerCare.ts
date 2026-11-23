import { z } from "zod";
import { maxRedeem, round2, type LoyaltySettings } from "./index";

/** Правила владельца из Excel «Ти-О-Ту-24-сценария-продаж», 20.11.2026. */
export const CARE_KEY = "customerCare";
export const CARE_LEGACY_EVENTS: Record<string, string> = {
  ACCEPTED: "ORDER_ACCEPTED",
  READY: "ORDER_READY",
  PICKUP: "PICKUP_REMINDER",
  REVIEW: "AFTER_ISSUE",
};
export const careSettings = z.object({
  enabled: z.boolean().default(false),
  sendEnabled: z.boolean().default(false),
  readyStageId: z.string().max(40).default(""),
  acceptedStageId: z.string().max(40).default(""),
  assessmentStageId: z.string().max(40).default(""),
  waitingStageId: z.string().max(40).default(""),
  administratorId: z.string().max(40).default(""),
  telegramUrl: z.string().url().max(300).default("https://t.me/ti_o_ty"),
  npsDays: z.number().int().min(1).max(90).default(5),
  npsMode: z.enum(["ALL", "EVERY_NTH", "RANDOM"]).default("RANDOM"),
  npsEvery: z.number().int().min(1).max(100).default(5),
  repeatBuyerDays: z.number().int().min(1).max(730).default(90),
  repeatLeadDays: z.number().int().min(1).max(730).default(30),
  competitorDays: z.number().int().min(1).max(180).default(14),
  templates: z.record(z.string(), z.string().min(5).max(3000)).default({}),
});
export type CareSettings = z.infer<typeof careSettings>;
export const CARE_DEFAULTS = careSettings.parse({});

export const CARE_TEMPLATES = [
  {
    code: "GREETING",
    title: "Приветствие",
    text: "Здравствуйте! «Ти-О-Ту», [имя администратора]. Подскажите, какой вещи нужен уход или ремонт? Пришлите общий вид и фото проблемных мест: предложим варианты, стоимость и срок.",
  },
  {
    code: "CALL",
    title: "После звонка",
    text: "Здравствуйте! Это [имя администратора], «Ти-О-Ту». По нашему разговору пришлите, пожалуйста, общий вид вещи и проблемные места. После осмотра уточним варианты, стоимость и срок. В какой мессенджер вам удобнее получить ответ?",
  },
  {
    code: "WEBSITE",
    title: "Заявка с сайта",
    text: "Здравствуйте! Это [имя администратора], «Ти-О-Ту». Получили вашу заявку по [запрос]. Подскажите, удобнее обсудить вопрос здесь или по телефону? Для предварительной оценки можно прислать фото вещи.",
  },
  {
    code: "CHANNEL",
    title: "Приглашение в Telegram",
    text: "В нашем Telegram-канале показываем работы до и после, делимся советами по уходу и предложениями мастерской: {канал}. Если вам интересно, подписывайтесь. По вашему заказу продолжим общаться здесь.",
  },
  {
    code: "SOURCE",
    title: "Источник",
    text: "Подскажите, пожалуйста, откуда вы узнали о «Ти-О-Ту»?",
  },
  {
    code: "QUOTE",
    title: "Оценка и следующий шаг",
    text: "По вашим фото: [работы], ориентировочная стоимость [сумма] ₽. Окончательно подтвердим после осмотра. Можно привезти вещи по адресу [адрес] или заказать курьера. От двух вещей доставка бесплатная; адрес и интервал подтвердим отдельно. Примеры работ: {канал}. Как вам удобнее передать вещи?",
  },
  {
    code: "TELEGRAM",
    title: "Telegram / нецелевой запрос",
    text: "С этим запросом сейчас помочь не сможем. В нашем Telegram-канале есть примеры до и после, советы по уходу и предложения мастерской: {канал}. Если возникнет вопрос по чистке или ремонту, напишите нам.",
  },
  {
    code: "LOYALTY",
    title: "Бонусы через 10 дней",
    text: "{имя}, спасибо, что выбрали «Ти-О-Ту»! На вашем счёте {бонусы} бонусов. Баланс и сроки: {ссылка}. 1 бонус = 1 ₽, бонусами можно оплатить до {процент}% стоимости химчистки. Условия приглашения друга: скидка {скидкаДруга}% на первый заказ, вам {бонусДруга} бонусов после выполнения условий программы. Помочь с новым заказом?",
  },
  {
    code: "EXPIRY",
    title: "Сгорание бонусов",
    text: "{имя}, напоминаем: {сгорает} ваших бонусов действуют до {дата}. 1 бонус = 1 ₽; ими можно оплатить до {процент}% стоимости химчистки. Ваш баланс и сроки: {ссылка}. Если планируете уход за вещами, поможем выбрать подходящий вариант.",
  },
  {
    code: "ACCEPTED",
    title: "Заказ принят / поступил от курьера",
    text: "{имя}, ваш заказ №{номер} принят. Состояние заказа, квитанция и бонусы: {ссылка}. Если появится вопрос, напишите нам здесь. Дополнительные работы выполняем только после согласования.",
  },
  {
    code: "READY",
    title: "Заказ готов",
    text: "{имя}, заказ №{номер} готов. Подскажите, когда удобно получить вещи? Квитанция и состояние заказа: {ссылка}",
  },
  {
    code: "PICKUP",
    title: "Забрать готовый заказ",
    text: "{имя}, заказ №{номер} готов и ждёт вас. Когда удобно получить вещи? При необходимости согласуем доставку. Состояние заказа: {ссылка}",
  },
  {
    code: "DELIVERY",
    title: "Курьер",
    text: "От двух вещей доставка бесплатная. Можем забрать вещи по адресу [адрес] в интервал [интервал]. Подтвердите, пожалуйста, состав вещей и удобное время. Стоимость работ согласуем после осмотра.",
  },
  {
    code: "EXTRA",
    title: "Согласование дополнительных работ",
    text: "Мастер обнаружил [факт]. Предлагаем [работа], чтобы [польза]. Доплата [сумма] ₽, итоговая стоимость [сумма] ₽, срок [дата]. Фото прикладываем. Подтвердите, пожалуйста, согласны ли вы. Без вашего согласия дополнительные работы не начинаем.",
  },
  {
    code: "ASSESSMENT",
    title: "Нет ответа на оценку",
    text: "Здравствуйте, {имя}! Вы успели посмотреть предложение по чистке или ремонту? Подскажите, остались ли вопросы по стоимости, сроку или передаче вещей. Если пока не актуально, согласуем удобную дату следующего контакта.",
  },
  {
    code: "REPEAT",
    title: "Повторный контакт",
    text: "Здравствуйте, {имя}! Вы разрешили напомнить об уходе или ремонте. Вопрос ещё актуален? Если нет, отметим и больше не будем возвращаться к нему.",
  },
  {
    code: "WAIT",
    title: "Ждун: сообщение через 10 дней",
    text: "Здравствуйте, {имя}! Возвращаюсь к вашему вопросу о чистке или ремонте. Он ещё актуален? Если удобнее позже, подскажите дату. Если напоминания не нужны, сообщите — больше не будем беспокоить.",
  },
  {
    code: "COMPLAINT",
    title: "Клиент недоволен",
    text: "Спасибо, что сообщили. Мне жаль, что результат вас не устроил. Уточните, пожалуйста, что именно не так; если удобно, пришлите фото. Вместе с мастером проверим ситуацию и до [время] предложим решение. Возможность скидки или бонуса обсудим отдельно после проверки.",
  },
  {
    code: "PHOTOS",
    title: "Фото результата",
    text: "{имя}, работы по заказу №{номер} завершены. После проверки результата добавили фото до и после на страницу заказа: {ссылка}. Подскажите, когда удобно получить вещи?",
  },
  {
    code: "REVIEW",
    title: "Честный отзыв с фото",
    text: "{имя}, спасибо, что доверили нам свои вещи! Поделитесь, пожалуйста, честным отзывом о работе «Ти-О-Ту» на Яндексе: {отзыв}. За отзыв с фото начислим 300 бонусных баллов после проверки публикации. Оценка может быть любой. Если остался вопрос по результату, напишите — поможем разобраться.",
  },
  {
    code: "NPS",
    title: "Анкета качества",
    text: "{имя}, спасибо, что доверили нам свои вещи! Помогите улучшить сервис: оцените результат и обслуживание в короткой анкете {анкета}. Честная оценка важна для нас.",
  },
  {
    code: "PROTECTION",
    title: "Защитная обработка",
    text: "Мастер рекомендует [обработка] для вашей вещи: [польза и ограничения]. Стоимость [сумма] ₽, срок [дата]. Добавить эту услугу? Без подтверждения состав заказа не меняем.",
  },
  {
    code: "COMPETITOR",
    title: "Как прошла работа у другого",
    text: "Здравствуйте, {имя}! Вы разрешили уточнить, как прошла чистка или ремонт. Устроил ли вас результат? Если остались вопросы по уходу, будем рады помочь.",
  },
  {
    code: "CLEANING",
    title: "Что входит в чистку",
    text: "Чистим вещь снаружи и внутри, отдельно работаем со стельками и шнурками. Подбираем профессиональные средства под материал и загрязнения. Возможность удаления запаха, пятен и ограничения результата мастер уточняет после осмотра. Состав работ, стоимость и срок согласуем до начала.",
  },
  {
    code: "BIRTHDAY",
    title: "День рождения",
    text: "{имя}, с днём рождения! Желаем лёгких шагов, любимых маршрутов и вещей, с которыми связано много хорошего. Спасибо, что выбираете «Ти-О-Ту». Если понадобится забота о любимой паре или сумке — мы рядом!",
  },
] as const;

/** Не подменяем неизвестные данные пустотой или вымышленными суммами. */
export function renderCareText(
  text: string,
  vars: Record<string, string>,
): string {
  return text.replace(
    /\{([^{}]+)\}/g,
    (whole, key: string) => vars[key] ?? whole,
  );
}
export function hasCarePlaceholders(text: string): boolean {
  return /\{[^{}]+\}|\[[^\]]+\]/.test(text);
}
export function needsSource(kind: string, sourceId?: string | null): boolean {
  return (kind === "WON" || kind === "LOST") && !sourceId?.trim();
}
export function careEventTitle(code: string): string {
  return (
    CARE_TEMPLATES.find((t) => t.code === code)?.title ??
    {
      ASSESSMENT_WAIT: "Проверка перехода в ожидание",
      SCHEDULE_DEAL: "Планирование действий по заказу",
      NPS_SELECTION: "Выбор заказа для анкеты",
    }[code] ??
    "Сообщение клиенту"
  );
}

export function isCareCleaning(
  category: { id?: string; slug?: string; name?: string } | null | undefined,
  ids: string[] = [],
): boolean {
  if (!category) return false;
  return ids.length
    ? ids.includes(category.id ?? "")
    : category.slug === "himchistka" ||
        category.name?.trim().toLowerCase() === "химчистка";
}

/** Общая денежная формула для API и интерфейса. Неизвестную базу подтверждает сотрудник. */
export function careRedeemLimit(p: {
  total: number;
  subtotal: number;
  cleaningSubtotal: number;
  discount: number;
  balance: number;
  paid: number;
  bonusPaid: number;
  settings: LoyaltySettings;
  manualBase?: number;
}) {
  const cleaning = Math.min(
    Math.max(0, p.cleaningSubtotal),
    Math.max(0, p.subtotal),
  );
  const mixed = cleaning > 0 && cleaning < p.subtotal;
  let base: number | null = Math.min(cleaning, p.total);
  if (p.discount > 0 && mixed) {
    switch (p.settings.cleaningDiscountRule) {
      case "PROPORTIONAL":
        base = round2((cleaning * p.total) / p.subtotal);
        break;
      case "CLEAN_FIRST":
        base = Math.max(0, cleaning - p.discount);
        break;
      default:
        base =
          p.manualBase !== undefined &&
          p.manualBase >= 0 &&
          p.manualBase <= Math.min(cleaning, p.total)
            ? p.manualBase
            : null;
    }
  }
  const cap =
    base === null
      ? 0
      : maxRedeem(base, Number.MAX_SAFE_INTEGER, {
          ...p.settings,
          redeemCapPct: Math.min(50, p.settings.redeemCapPct),
        });
  return {
    base,
    needsManualBase: base === null,
    limit: Math.max(
      0,
      Math.min(
        Math.floor(p.balance),
        cap - p.bonusPaid,
        Math.floor(p.total - p.paid),
      ),
    ),
  };
}
export function careSurveySelected(
  number: number,
  mode: CareSettings["npsMode"],
  every: number,
  random: number,
): boolean {
  return (
    mode === "ALL" ||
    (mode === "EVERY_NTH" ? number % every === 0 : random < 1 / every)
  );
}
export const careSurveyInput = z.object({
  recommendation: z.coerce.number().int().min(0).max(10),
  result: z.coerce.number().int().min(1).max(5),
  factor: z.enum(["QUALITY", "STAFF", "SPEED", "PRICE", "CONVENIENCE"]),
  comment: z.string().trim().max(2000).default(""),
});
