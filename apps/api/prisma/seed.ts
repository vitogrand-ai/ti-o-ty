/**
 * Демо-данные для разработки: пользователи, воронка, каталог, клиенты,
 * сделки во всех этапах, задачи, оплаты и пара диалогов.
 * Прод наполняется НЕ сидом: bun run db:create-admin + реальные данные.
 */
import { PrismaClient } from "@prisma/client";
import { dealAmount, lineTotal } from "@crmbase/shared";

const prisma = new PrismaClient();

console.log("🌱 Наполняю базу демо-данными…");

// ─── Очистка (порядок важен из-за внешних ключей) ───
await prisma.$transaction([
  prisma.message.deleteMany(),
  prisma.conversation.deleteMany(),
  prisma.interaction.deleteMany(),
  prisma.task.deleteMany(),
  prisma.payment.deleteMany(),
  prisma.dealItem.deleteMany(),
  prisma.dealAttachment.deleteMany(),
  prisma.deal.deleteMany(),
  prisma.stage.deleteMany(),
  prisma.pipeline.deleteMany(),
  prisma.product.deleteMany(),
  prisma.category.deleteMany(),
  prisma.clientAttachment.deleteMany(),
  prisma.client.deleteMany(),
  prisma.leadSource.deleteMany(),
  prisma.auditLog.deleteMany(),
  prisma.setting.deleteMany(),
  prisma.user.deleteMany(),
]);

// ─── Пользователи ───
const [admin, manager] = await Promise.all([
  prisma.user.create({
    data: {
      name: "Администратор",
      email: "admin@example.ru",
      role: "ADMIN",
      passwordHash: await Bun.password.hash("admin123"),
    },
  }),
  prisma.user.create({
    data: {
      name: "Мария Менеджер",
      email: "manager@example.ru",
      role: "MANAGER",
      passwordHash: await Bun.password.hash("manager123"),
    },
  }),
]);

// ─── Воронка по умолчанию: рабочие этапы из эскиза заказчика
// (data/доработка 1/CRM и воронка.jpg). «Ждун» (не ответил / пропал) и
// «Неквал» (нецелевой) — отстойники в конце рабочей части: сделка там ещё
// живая, но работы по ней не идут. Те же формулировки остаются и причинами
// отказа. Цвета контрастные — колонки различаются с одного взгляда. ───
const pipeline = await prisma.pipeline.create({
  data: {
    name: "Заказы",
    isDefault: true,
    stages: {
      create: [
        { name: "Новый заказ", kind: "OPEN", position: 0, color: "#2E90FA" },
        { name: "Оценка работ", kind: "OPEN", position: 1, color: "#7C5CFC" },
        {
          name: "Приёмка изделия",
          kind: "OPEN",
          position: 2,
          color: "#F79009",
          // С приёмки заказ считается выручкой (доработка 6, п. 3)
          revenueStart: true,
        },
        {
          name: "Цех",
          kind: "OPEN",
          position: 3,
          color: "#E8467C",
          // В цехе у карточки появляется «Светофор» по изделиям
          isWorkshop: true,
        },
        { name: "Выдача заказа", kind: "OPEN", position: 4, color: "#06A5A5" },
        { name: "Ждун", kind: "OPEN", position: 5, color: "#98A2B3" },
        { name: "Неквал", kind: "OPEN", position: 6, color: "#667085" },
        { name: "Успех", kind: "WON", position: 100, color: "#12B76A" },
        { name: "Отказ", kind: "LOST", position: 101, color: "#F04438" },
      ],
    },
  },
  include: { stages: true },
});
const stageByName = new Map(pipeline.stages.map((s) => [s.name, s]));

// ─── Источники ───
const sourceNames: [string, string][] = [
  ["Сайт", "#000CBF"],
  ["Рекомендация", "#12B76A"],
  ["Instagram", "#F04438"],
  ["ВКонтакте", "#2E90FA"],
  ["Telegram", "#0BA5EC"],
  ["Яндекс.Карты", "#F79009"],
];
const sources = await Promise.all(
  sourceNames.map(([name, color]) =>
    prisma.leadSource.create({ data: { name, color } }),
  ),
);

// ─── Каталог услуг Ти-О-Ту (цены — см. brand_assets/BRAND.md) ───
const categoryDefs: [string, string][] = [
  ["Химчистка", "himchistka"],
  ["Ремонт и реставрация", "remont"],
];
const [catClean, catRepair] = await Promise.all(
  categoryDefs.map(([name, slug]) =>
    prisma.category.create({ data: { name, slug } }),
  ),
);
const products = await Promise.all(
  [
    {
      name: "Химчистка кроссовок (текстиль)",
      type: "SERVICE",
      price: 2400,
      unit: "пара",
      categoryId: catClean.id,
    },
    {
      name: "Химчистка обуви (кожа/замша)",
      type: "SERVICE",
      price: 2800,
      unit: "пара",
      categoryId: catClean.id,
    },
    {
      name: "Химчистка сумки",
      type: "SERVICE",
      price: 2800,
      unit: "шт.",
      categoryId: catClean.id,
    },
    {
      name: "Комплексная реставрация",
      type: "SERVICE",
      price: 3500,
      unit: "шт.",
      categoryId: catRepair.id,
    },
    {
      name: "Покраска обуви / сумки",
      type: "SERVICE",
      price: 3000,
      unit: "шт.",
      categoryId: catRepair.id,
    },
    {
      name: "Замена молнии",
      type: "SERVICE",
      price: 1500,
      unit: "шт.",
      categoryId: catRepair.id,
    },
    {
      name: "Замена подошвы / набоек",
      type: "SERVICE",
      price: 2000,
      unit: "пара",
      categoryId: catRepair.id,
    },
    {
      name: "Растяжка обуви",
      type: "SERVICE",
      price: 1000,
      unit: "пара",
      categoryId: catRepair.id,
    },
  ].map((p, i) =>
    prisma.product.create({
      data: { ...(p as any), sku: `TIO-${String(i + 1).padStart(3, "0")}` },
    }),
  ),
);

// ─── Клиенты (СПб) ───
const clientDefs = [
  {
    name: "Иван Петров",
    phone: "+7 (921) 111-22-33",
  },
  {
    name: "Анна Смирнова",
    phone: "+7 (911) 222-33-44",
    email: "anna@example.com",
  },
  { name: "Сергей Кузнецов", phone: "+7 (981) 333-44-55" },
  {
    name: "ООО «Ресейл Маркет»",
    phone: "+7 (812) 444-55-66",
    company: "ООО «Ресейл Маркет»",
    inn: "7801234567",
  },
  { name: "Дарья Волкова", phone: "+7 (921) 555-66-77" },
  {
    name: "Павел Орлов",
    phone: "+7 (999) 666-77-88",
    email: "pavel@example.com",
  },
  // «Спящий» клиент — единственный заказ давно (для раздела «Продвижение»)
  { name: "Ольга Новикова", phone: "+7 (911) 777-88-99" },
];
const clients = await Promise.all(
  clientDefs.map((cd, i) =>
    prisma.client.create({
      data: {
        ...cd,
        phoneNorm: cd.phone.replace(/\D/g, "").replace(/^8/, "7"),
        sourceId: sources[i % sources.length].id,
      },
    }),
  ),
);

// ─── Сделки во всех этапах ───
const now = Date.now();
const day = 86400000;
const dealDefs: {
  title: string;
  stage: string;
  clientIdx: number;
  items: { idx: number; qty: number }[];
  discount?: number;
  daysAgo: number;
  lostReason?: string;
  paid?: number;
  /** Поля заказа химчистки (изделие, доставка, подрядчик) */
  order?: {
    itemName?: string;
    itemColor?: string;
    itemBrand?: string;
    itemCategory?: string;
    workCategory?: string;
    deliveryType?: string;
    deliveryAt?: Date;
    paymentType?: string;
    readyAt?: Date;
    issueType?: string;
    askReview?: boolean;
    contractorName?: string;
    contractorOrderNo?: string;
    masterName?: string;
    contractorSum?: number;
  };
}[] = [
  {
    title: "Химчистка 2 пар кроссовок",
    stage: "Новый заказ",
    clientIdx: 0,
    items: [{ idx: 0, qty: 2 }],
    daysAgo: 1,
    order: {
      itemName: "Кроссовки",
      itemColor: "Белый",
      itemBrand: "Nike",
      itemCategory: "Обувь",
      workCategory: "Химчистка",
      paymentType: "Наличный",
      deliveryType: "Офис",
      readyAt: new Date(now + 6 * day),
      askReview: true,
    },
  },
  {
    title: "Кеды: чистка + покраска",
    stage: "Оценка работ",
    clientIdx: 1,
    items: [
      { idx: 0, qty: 1 },
      { idx: 4, qty: 1 },
    ],
    daysAgo: 2,
    order: {
      itemName: "Кеды",
      itemColor: "Белый",
      itemBrand: "Converse",
      itemCategory: "Обувь",
      workCategory: "Комплекс",
      paymentType: "Карта",
      deliveryType: "Курьер",
      deliveryAt: new Date(now + 5 * day),
      readyAt: new Date(now + 4 * day),
      issueType: "Курьер",
    },
  },
  {
    title: "Сумка: чистка + замена молнии",
    stage: "Оценка работ",
    clientIdx: 1,
    items: [
      { idx: 2, qty: 1 },
      { idx: 5, qty: 1 },
    ],
    daysAgo: 3,
  },
  {
    title: "Кожаная куртка — химчистка",
    stage: "Приёмка изделия",
    clientIdx: 5,
    items: [{ idx: 1, qty: 1 }],
    daysAgo: 4,
    order: {
      itemName: "куртка кожаная чёрная",
      itemCategory: "Куртка",
      workCategory: "Химчистка",
      paymentType: "Перевод",
      readyAt: new Date(now + 5 * day),
    },
  },
  {
    title: "Реставрация угг + покраска",
    stage: "Цех",
    clientIdx: 3,
    items: [
      { idx: 3, qty: 1 },
      { idx: 4, qty: 1 },
    ],
    discount: 500,
    daysAgo: 6,
    order: {
      itemName: "Угги",
      itemColor: "Бежевый",
      itemBrand: "UGG",
      itemCategory: "Обувь",
      workCategory: "Реставрация",
      paymentType: "Счёт",
      readyAt: new Date(now + 3 * day),
      contractorName: "2 брата",
      contractorOrderNo: "1114",
      masterName: "Мирослав",
      contractorSum: 1960,
    },
  },
  {
    title: "Кожаные ботинки: чистка + набойки",
    stage: "Цех",
    clientIdx: 4,
    items: [
      { idx: 1, qty: 1 },
      { idx: 6, qty: 1 },
    ],
    daysAgo: 8,
    paid: 2000,
    order: {
      itemName: "ботинки кожаные коричневые",
      itemCategory: "Обувь",
      workCategory: "Ремонт",
      paymentType: "Карта",
      readyAt: new Date(now + day),
      issueType: "Офис",
      contractorName: "2 брата",
      contractorOrderNo: "1108",
      masterName: "Мирослав",
      contractorSum: 1500,
    },
  },
  {
    title: "Реставрация сумки — к выдаче",
    stage: "Выдача заказа",
    clientIdx: 2,
    items: [{ idx: 3, qty: 1 }],
    daysAgo: 9,
    paid: 3500,
    order: {
      itemName: "сумка кожаная бордовая",
      itemCategory: "Сумка",
      workCategory: "Реставрация",
      paymentType: "Карта",
      readyAt: new Date(now - day),
      issueType: "Курьер",
      deliveryAt: new Date(now + day),
      askReview: true,
    },
  },
  {
    title: "Угги: ждём ответа по покраске",
    stage: "Оценка работ",
    clientIdx: 0,
    items: [{ idx: 4, qty: 1 }],
    daysAgo: 12,
    order: {
      itemName: "угги серые",
      itemCategory: "Обувь",
      workCategory: "Покраска",
    },
  },
  {
    title: "Партия кроссовок для ресейла",
    stage: "Успех",
    clientIdx: 2,
    items: [{ idx: 0, qty: 3 }],
    daysAgo: 15,
    paid: 7200,
    order: { askReview: true },
  },
  {
    title: "Химчистка угг после зимы",
    stage: "Успех",
    clientIdx: 6,
    items: [{ idx: 1, qty: 1 }],
    daysAgo: 100,
    paid: 2800,
    order: { itemName: "угги коричневые", askReview: true },
  },
  {
    title: "Замшевые сапоги после зимы",
    stage: "Успех",
    clientIdx: 4,
    items: [{ idx: 1, qty: 2 }],
    daysAgo: 40,
    paid: 5600,
  },
  {
    title: "Растяжка туфель Павла",
    stage: "Отказ",
    clientIdx: 5,
    items: [{ idx: 7, qty: 1 }],
    daysAgo: 20,
    lostReason: "Дорого",
  },
];

for (const d of dealDefs) {
  const stage = stageByName.get(d.stage);
  if (!stage) continue;
  // Изделие живёт в позиции: первой достаётся то, что указано в заказе
  const items = d.items.map((it, i) => {
    const p = products[it.idx];
    const price = p.price.toNumber();
    return {
      productId: p.id,
      quantity: it.qty,
      price,
      lineTotal: lineTotal(price, it.qty),
      itemName: i === 0 ? (d.order?.itemName ?? null) : null,
      itemColor: i === 0 ? (d.order?.itemColor ?? null) : null,
      itemBrand: i === 0 ? (d.order?.itemBrand ?? null) : null,
    };
  });
  const discount = d.discount ?? 0;
  const createdAt = new Date(now - d.daysAgo * day);
  const closed = stage.kind !== "OPEN";
  const deal = await prisma.deal.create({
    data: {
      title: d.title,
      clientId: clients[d.clientIdx].id,
      pipelineId: pipeline.id,
      stageId: stage.id,
      sourceId: clients[d.clientIdx].sourceId,
      ownerId: Math.random() > 0.5 ? admin.id : manager.id,
      amount: dealAmount(items, discount, 0),
      discount,
      lostReason: d.lostReason ?? null,
      closedAt: closed ? new Date(createdAt.getTime() + 2 * day) : null,
      createdAt,
      items: { create: items },
      ...d.order,
    },
  });
  if (d.paid) {
    await prisma.payment.create({
      data: { dealId: deal.id, amount: d.paid, method: "TRANSFER" },
    });
  }
}

// ─── Задачи ───
const firstDeal = await prisma.deal.findFirst({
  orderBy: { createdAt: "desc" },
});
await Promise.all([
  prisma.task.create({
    data: {
      title: "Позвонить: согласовать цвет покраски",
      dueDate: new Date(now + day),
      dealId: firstDeal?.id,
      clientId: clients[0].id,
      assigneeId: manager.id,
    },
  }),
  prisma.task.create({
    data: {
      title: "Отправить фото «до/после» на согласование",
      dueDate: new Date(now - day), // просрочена — для виджета
      clientId: clients[3].id,
      assigneeId: manager.id,
    },
  }),
  prisma.task.create({
    data: {
      title: "Заказать курьера на выдачу (Лиговский, 48)",
      dueDate: new Date(now + 3 * day),
      clientId: clients[2].id,
      assigneeId: admin.id,
    },
  }),
]);

// ─── Лента общения ───
await prisma.interaction.create({
  data: {
    clientId: clients[0].id,
    type: "CALL",
    text: "Приняли 2 пары кроссовок, обсудили сроки — стандарт 5–7 дней, клиент согласен",
    author: manager.name,
  },
});

// ─── Диалоги (инбокс) ───
const convo = await prisma.conversation.create({
  data: {
    channel: "TELEGRAM",
    externalId: "demo-tg-1",
    contactName: "Иван Петров",
    contactHandle: "@ivan_petrov",
    clientId: clients[0].id,
    lastMessageText: "Добрый день! Сколько стоит химчистка замшевых кроссовок?",
    unread: 1,
  },
});
await prisma.message.createMany({
  data: [
    {
      conversationId: convo.id,
      direction: "IN",
      text: "Добрый день! Сколько стоит химчистка замшевых кроссовок?",
    },
  ],
});
await prisma.conversation.create({
  data: {
    channel: "WEB",
    externalId: "demo-web-1",
    contactName: "Заявка с сайта",
    contactHandle: "+7 900 000-00-00",
    lastMessageText: "Хочу сдать сумку в ремонт, порвалась молния",
    unread: 1,
    messages: {
      create: [
        {
          direction: "IN",
          text: "Хочу сдать сумку в ремонт, порвалась молния",
        },
      ],
    },
  },
});

// ─── Настройки ───
await prisma.setting.create({
  data: {
    key: "company",
    value: {
      name: "Ти-О-Ту",
      phone: "+7 (931) 228-68-78",
      email: "ti-o-ty@mail.ru",
      address: "Санкт-Петербург, Лиговский пр., 48, лит. З",
      inn: "",
    },
  },
});

console.log(
  "✅ Готово. Доступы: admin@example.ru / admin123, manager@example.ru / manager123",
);
await prisma.$disconnect();
