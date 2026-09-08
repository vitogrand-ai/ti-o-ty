import { describe, expect, it } from "bun:test";
import {
  CSV_BOM,
  type ExchangeDeal,
  type ExchangePayment,
  buildCommerceMl,
  buildDealsCsv,
  buildPaymentsCsv,
  escapeXml,
  xmlMoney,
} from "./commerceml";

const company = {
  name: "Ти-О-Ту",
  legalName: "ИП Иванов Иван Иванович",
  inn: "780000000000",
};

const deal: ExchangeDeal = {
  id: "deal-1",
  number: 123,
  createdAt: new Date("2026-09-01T08:00:00Z"),
  closedAt: new Date("2026-09-05T14:30:00Z"),
  amount: 4500,
  paid: 4500,
  clientId: "client-1",
  clientName: 'ООО "Ромашка" & Ко',
  clientPhone: "+7 911 000-00-00",
  clientInn: "7801234567",
  branchName: "Невский",
  stageName: "Успех",
  items: [
    { name: "Химчистка кроссовок", quantity: 2, price: 1500, sum: 3000 },
    { name: "Покраска", quantity: 1, price: 1500, sum: 1500 },
  ],
};

describe("экранирование XML", () => {
  it("гасит символы, ломающие документ", () => {
    expect(escapeXml('ООО "Ромашка" & Ко <тест>')).toBe(
      "ООО &quot;Ромашка&quot; &amp; Ко &lt;тест&gt;",
    );
  });

  it("апостроф в фамилии не рвёт атрибут", () => {
    expect(escapeXml("О'Коннор")).toBe("О&apos;Коннор");
  });
});

describe("суммы обмена", () => {
  it("всегда две цифры после точки", () => {
    expect(xmlMoney(1500)).toBe("1500.00");
    expect(xmlMoney(0.1 + 0.2)).toBe("0.30");
    expect(xmlMoney(1234.567)).toBe("1234.57");
  });
});

describe("CommerceML", () => {
  const xml = buildCommerceMl({
    company,
    deals: [deal],
    now: new Date("2026-09-09T10:00:00Z"),
  });

  it("начинается с объявления и корневого узла", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<КоммерческаяИнформация ВерсияСхемы="2.05"');
    expect(xml.trimEnd().endsWith("</КоммерческаяИнформация>")).toBe(true);
  });

  it("несёт номер, дату закрытия и сумму документа", () => {
    expect(xml).toContain("<Номер>123</Номер>");
    expect(xml).toContain("<Дата>2026-09-05</Дата>");
    expect(xml).toContain("<Время>14:30:00</Время>");
    expect(xml).toContain("<Сумма>4500.00</Сумма>");
  });

  it("описывает обе стороны сделки", () => {
    expect(xml).toContain("<Роль>Покупатель</Роль>");
    expect(xml).toContain("<Роль>Продавец</Роль>");
    expect(xml).toContain("<ИНН>7801234567</ИНН>");
    expect(xml).toContain("<ИНН>780000000000</ИНН>");
  });

  it("экранирует опасные символы в имени клиента", () => {
    expect(xml).toContain("&quot;Ромашка&quot;");
    expect(xml).not.toContain('"Ромашка"');
  });

  it("перечисляет состав работ", () => {
    expect(xml).toContain("<Наименование>Химчистка кроссовок</Наименование>");
    expect(xml).toContain("<Количество>2</Количество>");
    expect(xml).toContain("<Сумма>3000.00</Сумма>");
  });

  it("кладёт филиал и оплату в реквизиты", () => {
    expect(xml).toContain("<Наименование>Филиал</Наименование>");
    expect(xml).toContain("<Значение>Невский</Значение>");
    expect(xml).toContain("<Наименование>Оплачено</Наименование>");
  });

  it("пустой период даёт корректный пустой документ", () => {
    const empty = buildCommerceMl({ company, deals: [] });
    expect(empty).toContain("<КоммерческаяИнформация");
    expect(empty).toContain("</КоммерческаяИнформация>");
    expect(empty).not.toContain("<Документ>");
  });
});

describe("CSV для бухгалтерии", () => {
  it("начинается с BOM — иначе Excel ломает кириллицу", () => {
    expect(buildDealsCsv([deal]).startsWith(CSV_BOM)).toBe(true);
  });

  it("разделяет точкой с запятой и пишет суммы с запятой", () => {
    const csv = buildDealsCsv([deal]);
    expect(csv).toContain("Номер;Дата создания");
    expect(csv).toContain("4500,00");
  });

  it("берёт кавычки в поле с точкой с запятой в кавычки", () => {
    const csv = buildDealsCsv([
      { ...deal, clientName: 'ООО "Ромашка"; филиал' },
    ]);
    expect(csv).toContain('"ООО ""Ромашка""; филиал"');
  });

  it("считает долг как разницу суммы и оплаты", () => {
    const csv = buildDealsCsv([{ ...deal, paid: 1500 }]);
    expect(csv).toContain("3000,00");
  });

  it("оплаты выгружаются отдельной таблицей", () => {
    const payments: ExchangePayment[] = [
      {
        id: "p1",
        paidAt: new Date("2026-09-05T10:00:00Z"),
        amount: 4500,
        method: "CARD",
        dealNumber: 123,
        clientName: "Анна",
        branchName: null,
      },
    ];
    const csv = buildPaymentsCsv(payments);
    expect(csv).toContain("Дата;Заказ;Клиент");
    expect(csv).toContain("2026-09-05;123;Анна;;CARD;4500,00");
  });
});
