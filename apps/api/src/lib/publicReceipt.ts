import type { CompanySettings } from "@crmbase/shared";
import type { OrderPageData } from "./orderPage";
import { esc, money, day } from "./publicPage";

export function publicReceipt(
  data: OrderPageData,
  company: CompanySettings,
): string {
  const paid = data.payments.reduce((sum, p) => sum + p.amount, 0);
  return (
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Квитанция №' +
    data.number +
    '</title><style>body{font:15px system-ui;color:#182039;max-width:850px;margin:32px auto;padding:16px}table{border-collapse:collapse;width:100%;margin:24px 0}th,td{border:1px solid #ccc;padding:12px;text-align:left}button{padding:12px 20px} @media print{button{display:none}body{margin:0}}</style><button onclick="window.print()">Печать / сохранить PDF</button><h1>Квитанция №' +
    data.number +
    "</h1><p>" +
    esc(company.name) +
    "</p><p>" +
    esc([company.address, company.phone].filter(Boolean).join(" · ")) +
    "</p><table><thead><tr><th>Изделие и услуга</th><th>Количество</th><th>Сумма</th></tr></thead><tbody>" +
    data.items
      .map(
        (i) =>
          "<tr><td>" +
          esc([i.itemName, i.productName].filter(Boolean).join(" — ")) +
          "</td><td>" +
          i.quantity +
          "</td><td>" +
          esc(money(i.lineTotal)) +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table><p>Скидка: " +
    esc(money(data.discount)) +
    "</p><p><b>Итого: " +
    esc(money(data.amount)) +
    "</b></p><p>Оплачено: " +
    esc(money(paid)) +
    "</p><p>Осталось: " +
    esc(money(Math.max(0, data.amount - paid))) +
    "</p><p>Готовность: " +
    esc(data.readyAt ? day(data.readyAt) : "согласуется") +
    "</p></html>"
  );
}
