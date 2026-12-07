/**
 * ИИ-помощник в «Диалогах»: черновик ответа клиенту.
 *
 * Осознанно НЕ бот: по кнопке ✨ модель ничего не отправляет и не меняет
 * данные. Она готовит черновик, администратор читает, правит и отправляет
 * сам. Отвечать клиенту сам ИИ может только в режиме дежурного (lib/aiDuty).
 *
 * Перенесено из VIVA RENT CRM; промпт переписан под химчистку обуви и ремонт
 * сумок: цена по фото ориентировочная, окончательная — после осмотра мастером.
 */
import type { ChannelType, CompanySettings } from "@crmbase/shared";
import { prisma } from "../db";
import { mergeAiDuty } from "./aiDutyRules";
import {
  type AiEngine,
  assistComplete,
  modelFor,
  pickProvider,
  providersReady,
} from "./assistLlm";
import { readCompany } from "./settings";

/** Сколько последних сообщений диалога отдаём модели. */
const HISTORY_LIMIT = 30;
/** Сколько позиций каталога влезает в контекст. */
const CATALOG_LIMIT = 300;
/** Сколько последних заказов клиента показываем модели. */
const DEALS_LIMIT = 5;

export function assistConfigured(): boolean {
  const ready = providersReady();
  return ready.openrouter || ready.yandex;
}

async function readAiSettings() {
  try {
    const row = await prisma.setting.findUnique({
      where: { key: "aiDuty" },
      select: { value: true },
    });
    return mergeAiDuty(row?.value);
  } catch {
    // Настройки недоступны — это не повод не собрать черновик вовсе
    return mergeAiDuty(undefined);
  }
}

/** Провайдер и модель для запроса: из «Настроек», с подменой на второго. */
export async function assistEngine(): Promise<AiEngine> {
  const cfg = await readAiSettings();
  const provider = pickProvider(cfg.provider, providersReady());
  if (!provider) throw new Error("ИИ-помощник не настроен: нет ключа модели");
  return { provider, model: modelFor(provider, cfg.model) };
}

/** Подсказка модели по типу контакта (LEAD и CLIENT — обычный клиент). */
const KIND_HINT: Partial<Record<string, string>> = {
  PARTNER: "Тип контакта: партнёр или подрядчик, а не клиент.",
  STAFF: "Тип контакта: наш сотрудник.",
  SPAM: "Тип контакта: спам или ошибочный контакт.",
  OTHER: "Тип контакта: не клиент мастерской.",
};

/** Дата заказа по Москве: «12.12». Без Intl — см. isOffHours в shared. */
function ddmm(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 60 * 60_000);
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const mm = String(msk.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}`;
}

function hhmm(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 60 * 60_000);
  const h = String(msk.getUTCHours()).padStart(2, "0");
  const m = String(msk.getUTCMinutes()).padStart(2, "0");
  return `${ddmm(d)} ${h}:${m}`;
}

/** Переписка в виде простого текста: кто — что, и сведения о клиенте. */
export async function dialogText(conversationId: string): Promise<{
  header: string;
  history: string;
  channel: ChannelType;
} | null> {
  const convo = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      channel: true,
      contactName: true,
      kind: true,
      client: {
        select: {
          name: true,
          deals: {
            select: {
              number: true,
              title: true,
              itemName: true,
              readyAt: true,
              closedAt: true,
              stage: { select: { name: true, kind: true } },
            },
            orderBy: { createdAt: "desc" },
            take: DEALS_LIMIT,
          },
        },
      },
      messages: {
        select: {
          direction: true,
          text: true,
          author: true,
          attachments: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: HISTORY_LIMIT,
      },
    },
  });
  if (!convo) return null;

  const who = convo.client?.name || convo.contactName;
  const deals = convo.client?.deals ?? [];
  const past = deals.length
    ? `Заказы клиента (по карточке CRM, не подтверждение готовности): ${deals
        .map((d) => {
          const item = d.itemName || d.title;
          const ready =
            d.readyAt && d.stage.kind === "OPEN"
              ? `, плановая готовность ${ddmm(d.readyAt)}`
              : "";
          return `№${d.number} «${item}» — этап «${d.stage.name}»${ready}`;
        })
        .join("; ")}.`
    : "Раньше заказов не было.";
  const header = [
    `Канал: ${convo.channel}.`,
    who ? `Собеседник: ${who}.` : "",
    KIND_HINT[convo.kind] ?? "",
    past,
  ]
    .filter(Boolean)
    .join(" ");

  const history = [...convo.messages]
    .reverse()
    .map((m) => {
      const side =
        m.direction === "IN" ? "Клиент" : (m.author ?? "Администратор");
      const files = Array.isArray(m.attachments) ? m.attachments.length : 0;
      const text = [m.text, files ? `[вложение: ${files} шт.]` : ""]
        .filter(Boolean)
        .join(" ");
      return `[${hhmm(m.createdAt)}] ${side}: ${text}`;
    })
    .join("\n");

  return { header, history, channel: convo.channel };
}

/** Компактный прайс: модель должна называть реальные цены, а не выдумывать. */
async function catalogText(): Promise<string> {
  const items = await prisma.product.findMany({
    where: { active: true },
    select: {
      name: true,
      price: true,
      unit: true,
      category: { select: { name: true } },
    },
    orderBy: [{ category: { name: "asc" } }, { name: "asc" }],
    take: CATALOG_LIMIT,
  });
  return items
    .map(
      (p) =>
        `${p.category?.name ?? "Прочее"} · ${p.name} — ${Math.round(Number(p.price))} ₽${p.unit ? `/${p.unit}` : ""}`,
    )
    .join("\n");
}

/** Промпт зависит от карточки компании: название, адрес, телефон. */
const draftSystem = (co: CompanySettings) =>
  `Ты — помощник администратора мастерской «${co.name || "Ти-О-Ту"}»: химчистка обуви, ремонт и уход за обувью и сумками${
    co.address || co.phone
      ? ` (${[co.address, co.phone && `телефон ${co.phone}`].filter(Boolean).join(", ")})`
      : ""
  }.
Твоя задача — написать ЧЕРНОВИК ответа клиенту, который администратор проверит и отправит.

Сначала пойми, кто пишет и зачем. Обычно клиенту нужна чистка, ремонт или уход за вещью.
Но пишут и другие: поставщики, рекламщики, соискатели. Если собеседник ПРЕДЛАГАЕТ нам
своё, а не просит у нас, ответь коротко и вежливо: поблагодари и скажи, что передашь
руководителю. На спам — одна короткая фраза.

Правила:
- Пиши по-русски, дружелюбно и по делу, без канцелярита.
- Сначала помоги человеку с его задачей, потом предлагай услугу.
- Чтобы оценить работу, нужны общий вид вещи и фото проблемных мест. Если фото ещё нет — попроси их.
- Цены бери ТОЛЬКО из прайса ниже и называй их ориентировочными: окончательную стоимость и срок подтверждают после осмотра вещи мастером.
- Если услуги нет в прайсе — не называй цену, скажи, что администратор оценит по фото.
- Не обещай результат: удаление пятен, запаха, восстановление цвета подтверждает мастер после осмотра. Не обещай уничтожить бактерии, грибок или плесень.
- Плановая готовность в карточке не значит, что вещь готова. О готовности говори осторожно: «по карточке заказ на этапе …, администратор подтвердит».
- Не выдумывай скидок, бонусов и условий. Называй только то, что есть в условиях компании ниже.
- Заверши сообщение одним конкретным вопросом о следующем шаге (например, как удобнее передать вещи).
- Ответ — только текст сообщения клиенту, без пояснений и без кавычек вокруг.`;

/**
 * Добавка к промпту дежурного (см. lib/aiDuty): текст уходит клиенту без
 * проверки человеком, поэтому рамки жёстче.
 */
const DUTY_SYSTEM = `Сейчас нерабочее время: администратор в сети с утра, отвечаешь ты.
Дополнительные правила для этого режима:
- Ответ короткий: 2–4 предложения. Это мессенджер, а не письмо.
- Ничего НЕ оформляй и не подтверждай: заказ, курьера, время забора, готовность.
- Не назначай встречи, звонки и время — этим займётся администратор.
- Если вопрос сложный (нестандартный ремонт, претензия, оплата, возврат) — не выдумывай ответ, скажи, что администратор разберётся утром.
- Цена — только из прайса и только ориентировочная.`;

/** Как пишет живой человек, а не автоответчик (форма, а не смысл). */
const HUMAN_TONE = `Как писать, чтобы это читалось по-человечески:
- Здоровайся ТОЛЬКО в первом сообщении диалога. Дальше сразу к делу.
- Никаких списков, маркеров, заголовков и звёздочек — сплошной текст.
- Живые короткие фразы. Запрещены обороты «в связи с», «осуществляем», «данный», «по вашему запросу», «благодарим за обращение».
- Если имя собеседника известно — обратись по имени один раз.
- Не пересказывай вопрос клиента обратно, отвечай на него.
- Максимум один вопрос в сообщении.
- Смайлы не используй. Восклицательных знаков не больше одного.
- Цифры пиши как в переписке: «1 500 ₽», а не «1500.00 руб.».
- Если ответ длиннее трёх строк — раздели его на два абзаца пустой строкой: они уйдут двумя сообщениями.`;

/** Авито режет объявления за увод переписки в мессенджеры и контакты в чате. */
const AVITO_TONE = `Это чат Авито:
- Не зови в WhatsApp/Telegram, не давай телефон, почту и ссылки — за это Авито блокирует объявления.
- Отвечай ещё короче обычного.`;

/** Черновик ответа клиенту по контексту диалога, прайсу и условиям. */
export async function draftReply(
  conversationId: string,
  opts?: {
    /** Ответ уходит клиенту сам, без человека: строже рамки */
    duty?: boolean;
    /** Приписка в конце (из настроек дежурства). Только в первом ответе */
    signature?: string;
  },
): Promise<string> {
  const dialog = await dialogText(conversationId);
  if (!dialog) throw new Error("Диалог не найден");
  const [catalog, cfg, company] = await Promise.all([
    catalogText(),
    readAiSettings(),
    readCompany(),
  ]);
  const knowledge = cfg.knowledge.trim();
  const engine = await assistEngine();

  const text = await assistComplete(engine, {
    maxTokens: 1500,
    temperature: 0.4,
    system: [
      draftSystem(company),
      HUMAN_TONE,
      ...(dialog.channel === "AVITO" ? [AVITO_TONE] : []),
      ...(knowledge
        ? [
            `Условия компании — это можно называть клиенту самому, не отправляя его к администратору:\n${knowledge}`,
          ]
        : []),
      ...(opts?.duty
        ? [
            DUTY_SYSTEM +
              (opts.signature
                ? `\n- Заверши сообщение фразой по смыслу: «${opts.signature}»`
                : ""),
          ]
        : []),
      `Прайс (услуга — базовая цена):\n${catalog}`,
    ],
    user: `${dialog.header}\n\nПереписка:\n${dialog.history}\n\nНапиши следующий ответ клиенту.`,
  });
  return text.trim();
}
