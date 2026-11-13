import { describe, expect, test } from "bun:test";
import { companySettings } from "@crmbase/shared";
import { type OrderPageData, orderPageBody } from "./orderPage";
import { day } from "./publicPage";

/**
 * Плановый срок берём относительно «сегодня»: фиксированная дата в фикстуре
 * со временем протухала — страница честно заменяла её на «Срок уточняем»,
 * и тест падал сам по себе.
 */
const READY_AT = new Date(Date.now() + 5 * 86_400_000);

const COMPANY = companySettings.parse({
  name: "Ти-О-Ту",
  phone: "+7 (931) 228-68-78",
  address: "СПб, Лиговский пр., 48",
});

const STAGES = [
  { id: "s1", name: "Новый заказ", kind: "OPEN" as const, position: 0 },
  { id: "s2", name: "Приёмка изделия", kind: "OPEN" as const, position: 1 },
  { id: "s3", name: "Цех", kind: "OPEN" as const, position: 2 },
  { id: "won", name: "Выдача заказа", kind: "WON" as const, position: 98 },
  { id: "lost", name: "Отказ", kind: "LOST" as const, position: 99 },
];

/** Заказ «в цеху»: две услуги, внесена предоплата. */
function order(over: Partial<OrderPageData> = {}): OrderPageData {
  return {
    number: 1042,
    amount: 3500,
    discount: 0,
    deliveryCost: null,
    pickupCost: null,
    itemName: "Кроссовки Nike Air Force",
    itemCategory: "Обувь",
    workCategory: "Химчистка",
    itemBrand: "Nike",
    itemColor: "Белый",
    readyAt: READY_AT,
    deliveryType: null,
    deliveryAt: null,
    pickupAt: null,
    issueType: "Офис",
    ownerName: "Анна",
    stage: { id: "s3", name: "Цех", kind: "OPEN" },
    stages: STAGES,
    items: [
      {
        productName: "Химчистка кожи",
        quantity: 1,
        lineTotal: 2800,
        itemName: "Кроссовки Nike Air Force",
        note: null,
      },
      {
        productName: "Покраска подошвы",
        quantity: 1,
        lineTotal: 700,
        itemName: null,
        note: "жёлтые разводы",
      },
    ],
    payments: [{ amount: 1500, paidAt: new Date("2026-08-26T12:00:00+03:00") }],
    ...over,
  };
}

const render = (o: OrderPageData) => orderPageBody(o, "abc123", COMPANY);

describe("страница заказа", () => {
  test("клиент видит номер, изделие, этап и подсказку по нему", () => {
    const html = render(order());
    expect(html).toContain("Заказ № 1042");
    expect(html).toContain("Кроссовки Nike Air Force");
    expect(html).toContain("Nike · Белый · Химчистка");
    expect(html).toContain("Изделие в работе у мастера");
    expect(html).toContain("Ваш менеджер — Анна.");
  });

  test("деньги сходятся: работы, итог и остаток", () => {
    const html = render(order()).replace(/\s/g, " ");
    expect(html).toContain("3 500 ₽"); // итого
    expect(html).toContain("Внесена предоплата");
    expect(html).toContain("остаток 2 000 ₽");
  });

  test("скидка и работа курьера показаны отдельными строками", () => {
    const html = render(
      order({
        discount: 500,
        deliveryCost: 400,
        pickupCost: 300,
        amount: 3000,
      }),
    ).replace(/\s/g, " ");
    expect(html).toContain("Скидка");
    expect(html).toContain("−500 ₽");
    // Курьер не входит в итог — только отдельными строками ниже
    expect(html).toContain("Вывоз курьером");
    expect(html).toContain("Доставка курьером");
    expect(html).toContain("оплачивается отдельно");
  });

  test("скидка не показывается больше стоимости работ", () => {
    const html = render(order({ discount: 99999, amount: 0 })).replace(
      /\s/g,
      " ",
    );
    expect(html).toContain("−3 500 ₽");
    expect(html).not.toContain("−99 999 ₽");
  });

  test("путь заказа отмечает текущий этап и пройденные", () => {
    const html = render(order());
    expect(html).toContain('<li class="now"><b>В работе</b><span>сейчас здесь');
    expect(html).toContain('<li class="past"><b>Принят</b>');
    expect(html).toContain("<b>Готов</b>");
    expect(html).toContain("<b>Выдан</b>");
    expect(html).not.toContain("Путь заказа");
  });

  test("плановый срок готовности показан датой", () => {
    expect(render(order())).toContain(day(READY_AT));
  });

  test("просроченный срок заменяется на «уточняем», а не пугает старой датой", () => {
    const html = render(
      order({ readyAt: new Date("2020-01-01T12:00:00+03:00") }),
    );
    expect(html).toContain("Срок уточняем");
    expect(html).not.toContain("2020");
  });

  test("выданный заказ: про срок больше не пишем", () => {
    const html = render(
      order({ stage: { id: "won", name: "Выдача заказа", kind: "WON" } }),
    );
    expect(html).toContain("Заказ выдан");
    expect(html).toContain("pill live");
  });

  test("отказ: путь заказа не рисуем", () => {
    const html = render(
      order({ stage: { id: "lost", name: "Отказ", kind: "LOST" } }),
    );
    expect(html).not.toContain("Путь заказа");
    expect(html).toContain("Заказ закрыт");
  });

  test("несобранный расчёт не выдаём за «оплачено»", () => {
    const html = render(order({ amount: 0, items: [], payments: [] }));
    expect(html).toContain("Сумму уточняем");
    expect(html).not.toContain("Оплачено");
  });

  test("данные клиента экранируются — разметку со стороны не вставить", () => {
    const html = render(
      order({ itemName: '<img src=x onerror="alert(1)">', ownerName: null }),
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });

  test("внутренняя кухня на страницу не попадает", () => {
    const html = render(order());
    // Полей подрядчика и мастера нет во входном типе — проверяем, что и
    // случайной утечки в разметке нет
    for (const secret of ["contractorSum", "masterName", "workshop", "notes"]) {
      expect(html).not.toContain(secret);
    }
  });

  test("форма вопроса шлёт запрос по адресу своей же ссылки", () => {
    expect(render(order())).toContain('"/api/order/abc123/ask"');
  });

  test("подвал берёт контакты из настроек компании", () => {
    expect(render(order())).toContain("СПб, Лиговский пр., 48");
  });
});
