/**
 * Выгрузка для бухгалтерии: CommerceML 2 и CSV (доработка 7, п. 10).
 *
 * Полноценный двусторонний обмен с 1С здесь не нужен и вреден: он требует
 * поднятого веб-сервиса на стороне 1С, согласования справочников и разбора
 * встречных документов. Бухгалтеру химчистки нужно другое — раз в месяц
 * забрать реализацию и оплаты. Поэтому выгрузка односторонняя, файлом.
 *
 * Модуль чистый: prisma здесь нет, на вход приходят уже собранные строки.
 * Это позволяет проверить формат юнит-тестом и не тащить базу в разбор XML.
 */

/** Экранирование значений XML. Без него апостроф в имени ломает документ. */
export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Дата в формате CommerceML: ГГГГ-ММ-ДД. */
export function xmlDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Время в формате CommerceML: ЧЧ:ММ:СС. */
export function xmlTime(d: Date): string {
  return d.toISOString().slice(11, 19);
}

/** Сумма для обмена: точка-разделитель и ровно две цифры после неё. */
export function xmlMoney(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

export interface ExchangeCompany {
  name: string;
  legalName: string;
  inn: string;
}

export interface ExchangeItem {
  name: string;
  quantity: number;
  price: number;
  sum: number;
}

export interface ExchangeDeal {
  id: string;
  number: number;
  createdAt: Date;
  closedAt: Date | null;
  amount: number;
  paid: number;
  clientId: string;
  clientName: string;
  clientPhone: string | null;
  clientInn: string | null;
  branchName: string | null;
  stageName: string;
  items: ExchangeItem[];
}

export interface ExchangePayment {
  id: string;
  paidAt: Date;
  amount: number;
  method: string;
  dealNumber: number;
  clientName: string;
  branchName: string | null;
}

/**
 * Документы реализации в CommerceML 2.
 *
 * Состав намеренно минимальный: контрагент, сумма, состав работ. Товарные
 * характеристики, склады и договоры химчистке не нужны, а лишние узлы 1С
 * заставляет сопоставлять вручную при первой загрузке.
 */
export function buildCommerceMl(params: {
  company: ExchangeCompany;
  deals: ExchangeDeal[];
  now?: Date;
}): string {
  const { company, deals, now = new Date() } = params;
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    '<КоммерческаяИнформация ВерсияСхемы="2.05" ' +
      `ДатаФормирования="${xmlDate(now)}">`,
  );

  for (const deal of deals) {
    const date = deal.closedAt ?? deal.createdAt;
    lines.push("  <Документ>");
    lines.push(`    <Ид>${escapeXml(deal.id)}</Ид>`);
    lines.push(`    <Номер>${deal.number}</Номер>`);
    lines.push(`    <Дата>${xmlDate(date)}</Дата>`);
    lines.push(`    <Время>${xmlTime(date)}</Время>`);
    lines.push("    <ХозОперация>Продажа</ХозОперация>");
    lines.push("    <Роль>Продавец</Роль>");
    lines.push("    <Валюта>RUB</Валюта>");
    lines.push("    <Курс>1</Курс>");
    lines.push(`    <Сумма>${xmlMoney(deal.amount)}</Сумма>`);

    lines.push("    <Контрагенты>");
    lines.push("      <Контрагент>");
    lines.push(`        <Ид>${escapeXml(deal.clientId)}</Ид>`);
    lines.push(
      `        <Наименование>${escapeXml(deal.clientName)}</Наименование>`,
    );
    if (deal.clientInn) {
      lines.push(`        <ИНН>${escapeXml(deal.clientInn)}</ИНН>`);
    }
    lines.push("        <Роль>Покупатель</Роль>");
    if (deal.clientPhone) {
      lines.push("        <Контакты><Контакт>");
      lines.push("          <Тип>Телефон</Тип>");
      lines.push(
        `          <Значение>${escapeXml(deal.clientPhone)}</Значение>`,
      );
      lines.push("        </Контакт></Контакты>");
    }
    lines.push("      </Контрагент>");
    lines.push("      <Контрагент>");
    lines.push(
      `        <Наименование>${escapeXml(company.legalName || company.name)}</Наименование>`,
    );
    if (company.inn) lines.push(`        <ИНН>${escapeXml(company.inn)}</ИНН>`);
    lines.push("        <Роль>Продавец</Роль>");
    lines.push("      </Контрагент>");
    lines.push("    </Контрагенты>");

    lines.push("    <Товары>");
    for (const item of deal.items) {
      lines.push("      <Товар>");
      lines.push(
        `        <Наименование>${escapeXml(item.name)}</Наименование>`,
      );
      lines.push('        <БазоваяЕдиница Код="796">шт</БазоваяЕдиница>');
      lines.push(
        `        <ЦенаЗаЕдиницу>${xmlMoney(item.price)}</ЦенаЗаЕдиницу>`,
      );
      lines.push(`        <Количество>${item.quantity}</Количество>`);
      lines.push(`        <Сумма>${xmlMoney(item.sum)}</Сумма>`);
      lines.push("      </Товар>");
    }
    lines.push("    </Товары>");

    // Филиал и этап кладём в реквизиты: 1С их не разбирает, но бухгалтер
    // видит, к какой точке отнести выручку.
    lines.push("    <ЗначенияРеквизитов>");
    if (deal.branchName) {
      lines.push("      <ЗначениеРеквизита>");
      lines.push("        <Наименование>Филиал</Наименование>");
      lines.push(`        <Значение>${escapeXml(deal.branchName)}</Значение>`);
      lines.push("      </ЗначениеРеквизита>");
    }
    lines.push("      <ЗначениеРеквизита>");
    lines.push("        <Наименование>Оплачено</Наименование>");
    lines.push(`        <Значение>${xmlMoney(deal.paid)}</Значение>`);
    lines.push("      </ЗначениеРеквизита>");
    lines.push("      <ЗначениеРеквизита>");
    lines.push("        <Наименование>Этап</Наименование>");
    lines.push(`        <Значение>${escapeXml(deal.stageName)}</Значение>`);
    lines.push("      </ЗначениеРеквизита>");
    lines.push("    </ЗначенияРеквизитов>");

    lines.push("  </Документ>");
  }

  lines.push("</КоммерческаяИнформация>");
  return lines.join("\n");
}

/**
 * Строка CSV. Разделитель — точка с запятой: Excel в русской локали
 * открывает такой файл сразу, а с запятой сваливает всё в один столбец.
 */
function csvRow(cells: (string | number | null | undefined)[]): string {
  return cells
    .map((cell) => {
      const s = cell === null || cell === undefined ? "" : String(cell);
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(";");
}

/** Метка порядка байт — без неё Excel читает кириллицу как «РџСЂРёРІРµС‚». */
export const CSV_BOM = "﻿";

/** Сумма для CSV: запятая-разделитель, как ждёт русский Excel. */
function csvMoney(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2).replace(".", ",");
}

/** Реализация по заказам — таблицей. */
export function buildDealsCsv(deals: ExchangeDeal[]): string {
  const rows = [
    csvRow([
      "Номер",
      "Дата создания",
      "Дата закрытия",
      "Клиент",
      "ИНН",
      "Телефон",
      "Филиал",
      "Этап",
      "Сумма",
      "Оплачено",
      "Долг",
      "Состав работ",
    ]),
  ];

  for (const d of deals) {
    rows.push(
      csvRow([
        d.number,
        xmlDate(d.createdAt),
        d.closedAt ? xmlDate(d.closedAt) : "",
        d.clientName,
        d.clientInn ?? "",
        d.clientPhone ?? "",
        d.branchName ?? "",
        d.stageName,
        csvMoney(d.amount),
        csvMoney(d.paid),
        csvMoney(Math.max(0, d.amount - d.paid)),
        d.items.map((i) => `${i.name} × ${i.quantity}`).join(", "),
      ]),
    );
  }
  return CSV_BOM + rows.join("\r\n");
}

/** Оплаты — таблицей: по ней бухгалтер сверяет кассу и эквайринг. */
export function buildPaymentsCsv(payments: ExchangePayment[]): string {
  const rows = [
    csvRow(["Дата", "Заказ", "Клиент", "Филиал", "Способ оплаты", "Сумма"]),
  ];
  for (const p of payments) {
    rows.push(
      csvRow([
        xmlDate(p.paidAt),
        p.dealNumber,
        p.clientName,
        p.branchName ?? "",
        p.method,
        csvMoney(p.amount),
      ]),
    );
  }
  return CSV_BOM + rows.join("\r\n");
}
