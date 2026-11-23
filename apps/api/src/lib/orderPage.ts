/**
 * Вёрстка публичной страницы заказа.
 *
 * Модуль чистый: на вход — простые числа, даты и строки, на выход — HTML.
 * Выборку из базы и границу приватности (явный `select`) держит роутер
 * `routes/publicOrder.ts`, поэтому саму страницу можно проверять тестами без
 * Docker — а ломается в ней ровно то, что видит клиент.
 */
import {
  type CompanySettings,
  type StageKind,
  clientStageHint,
  subtotalOf,
  cashbackFor,
} from "@crmbase/shared";
import { type PortalStage, paymentSummary, readyLabel } from "./portal";
import { day, dayMaybeTime, esc, footer, jsLit, money } from "./publicPage";
import { clientOrderStep } from "./revision8";

/** Данные заказа в том виде, в каком они уходят на страницу. */
export interface OrderPageData {
  photos?: { id: string; kind: string | null }[];
  loyaltyExpiry?: { remaining: number; expiresAt: Date | null }[];
  cashback?: number;
  cashbackAwarded?: boolean;
  loyaltyBalance?: number;
  number: number;
  amount: number;
  discount: number;
  deliveryCost: number | null;
  pickupCost: number | null;
  itemName: string | null;
  itemCategory: string | null;
  workCategory: string | null;
  itemBrand: string | null;
  itemColor: string | null;
  readyAt: Date | null;
  deliveryType: string | null;
  deliveryAt: Date | null;
  pickupAt: Date | null;
  issueType: string | null;
  ownerName: string | null;
  stage: { id: string; name: string; kind: StageKind } | null;
  stages: PortalStage[];
  items: {
    productName: string;
    quantity: number;
    lineTotal: number;
    itemName: string | null;
    note: string | null;
  }[];
  payments: { amount: number; paidAt: Date }[];
}

/** Цвет пилюли статуса: работа идёт, заказ выдан или закрыт отказом. */
function statusTone(kind: StageKind): string {
  if (kind === "WON") return "live";
  if (kind === "LOST") return "off";
  return "";
}

/**
 * Тело страницы заказа.
 *
 * @param token адрес страницы — нужен форме вопроса, чтобы отправить его в API
 */
export function orderPageBody(
  d: OrderPageData,
  token: string,
  company: CompanySettings,
): string {
  const kind: StageKind = d.stage?.kind ?? "OPEN";
  const closed = kind !== "OPEN";
  const delivery = d.deliveryCost ?? 0;
  const pickup = d.pickupCost ?? 0;
  const subtotal = subtotalOf(d.items.map((i) => ({ lineTotal: i.lineTotal })));
  const pay = paymentSummary(d.amount, d.payments);

  // Что за вещь: наименование из заказа, а описание собираем из бренда, цвета
  // и категории работ — так клиент сразу узнаёт свою пару.
  const itemTitle = d.itemName?.trim() || `Заказ № ${d.number}`;
  const itemAbout =
    [d.itemBrand, d.itemColor, d.workCategory].filter(Boolean).join(" · ") ||
    d.itemCategory ||
    "";

  const step = d.stage ? clientOrderStep(d.stage) : null;
  const steps =
    step === null
      ? []
      : ["Принят", "В работе", "Готов", "Выдан"].map((label, index) => ({
          label,
          past: index < step,
          current: index === step,
        }));
  const stepsHtml = steps
    .map(
      (s) =>
        `<li class="${s.past ? "past" : s.current ? "now" : ""}"><b>${esc(
          s.label,
        )}</b>${s.current ? "<span>сейчас здесь</span>" : ""}</li>`,
    )
    .join("");

  const ready = readyLabel(d.readyAt, closed);
  const readyHtml = `<div class="row"><div>${esc(ready.label)}</div><span>${
    // Просроченный срок клиенту не показываем датой: работа ещё идёт, и старая
    // дата прочиталась бы как «нас обманули».
    d.readyAt && !ready.overdue && !closed ? esc(day(d.readyAt)) : "—"
  }</span></div>`;

  const issueHtml = d.issueType
    ? `<div class="row"><div>Выдача</div><span>${esc(d.issueType)}</span></div>`
    : "";
  const deliveryHtml = d.deliveryAt
    ? `<div class="row"><div>Доставка${
        d.deliveryType ? `<span class="sub">${esc(d.deliveryType)}</span>` : ""
      }</div><span>${esc(dayMaybeTime(d.deliveryAt))}</span></div>`
    : "";
  // Вывоз — когда курьер забирает вещь у клиента
  const pickupHtml = d.pickupAt
    ? `<div class="row"><div>Вывоз курьером</div><span>${esc(dayMaybeTime(d.pickupAt))}</span></div>`
    : "";

  const itemsHtml = d.items
    .map((it) => {
      const sub = [it.itemName, it.note].filter(Boolean).join(" · ");
      return `<div class="row">
        <div>${esc(it.productName)}${
          sub ? `<span class="sub">${esc(sub)}</span>` : ""
        }</div>
        <span>${it.quantity > 1 ? `${it.quantity} × ` : ""}${money(it.lineTotal)}</span>
      </div>`;
    })
    .join("");

  // Скидка не может «съесть» больше, чем стоят работы: итог тоже зажат нулём
  // (dealAmount), и разбивка обязана с ним сходиться.
  const shownDiscount = Math.min(d.discount, subtotal);
  const moneyRows = [
    subtotal > 0
      ? `<div class="row"><div>Работы</div><span>${money(subtotal)}</span></div>`
      : "",
    shownDiscount > 0
      ? `<div class="row"><div>Скидка</div><span>−${money(shownDiscount)}</span></div>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  // Работа курьера в сумму заказа не входит — показываем её после итога,
  // чтобы разбивка сходилась с «Итого по заказу»
  const courierRows = [
    pickup > 0
      ? `<div class="row"><div>Вывоз курьером<span class="sub">оплачивается отдельно</span></div><span>${money(pickup)}</span></div>`
      : "",
    delivery > 0
      ? `<div class="row"><div>Доставка курьером<span class="sub">оплачивается отдельно</span></div><span>${money(delivery)}</span></div>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const paymentsHtml = d.payments
    .map(
      (p) =>
        `<div class="row"><div>Оплата от ${esc(day(p.paidAt))}</div><span>${money(
          p.amount,
        )}</span></div>`,
    )
    .join("");

  return `
  <div class="cover">
    <div class="brand">
      <img src="/logo-wordmark.png" alt="Ти-О-Ту" />
      <span class="no">Заказ № ${d.number}</span>
    </div>
    <h1>${esc(itemTitle)}</h1>
    <p class="when">${esc(itemAbout)}</p>
    <p style="margin-top:14px">
      <span class="pill ${statusTone(kind)}"><i class="dot"></i>${esc(
        d.stage?.name ?? "В работе",
      )}</span>
    </p>
  </div>
  <div class="body">
    <p class="cap">Что сейчас</p>
    <p class="lead">${esc(clientStageHint(d.stage?.name ?? "", kind))}</p>
    ${
      d.ownerName
        ? `<p class="muted" style="margin:0;font-size:13.5px">Ваш менеджер — ${esc(
            d.ownerName,
          )}.</p>`
        : ""
    }

    ${
      stepsHtml
        ? `<p class="cap sp">Статус заказа</p><ul class="steps">${stepsHtml}</ul>`
        : ""
    }

    <p class="cap sp"><a href="/api/order/${encodeURIComponent(token)}/receipt">Открыть квитанцию</a></p>
    <p class="cap sp">Программа лояльности</p>
    <p>${kind === "LOST" ? "Заказ закрыт без начисления бонусов" : `${d.cashbackAwarded ? "Начислено" : "После выдачи начислим"}: <b>${Math.max(0, d.cashback ?? cashbackFor(d.amount))} бонусов</b>. 1 бонус = 1 ₽.`}</p>
    ${d.loyaltyBalance !== undefined ? `<p>Баланс: ${Math.max(0, d.loyaltyBalance)} бонусов.</p>` : ""}
    ${(d.loyaltyExpiry ?? []).map((b) => `<p>Действует до ${b.expiresAt ? esc(day(b.expiresAt)) : "уточнения"}: ${b.remaining} бонусов.</p>`).join("")}
    ${(d.photos ?? []).length ? `<p class="cap sp">Фото результата</p><div style="display:flex;gap:12px;flex-wrap:wrap">${(d.photos ?? []).map((p) => `<figure style="margin:0;max-width:45%"><figcaption>${p.kind === "BEFORE" ? "До" : "После"}</figcaption><img style="max-width:100%;border-radius:12px" src="/api/order/${encodeURIComponent(token)}/photos/${encodeURIComponent(p.id)}" alt="${p.kind === "BEFORE" ? "До работ" : "После работ"}"></figure>`).join("")}</div>` : ""}
    <p class="cap sp">Сроки</p>
    ${readyHtml}
    ${issueHtml}
    ${pickupHtml}
    ${deliveryHtml}

    ${itemsHtml ? `<p class="cap sp">Что делаем</p>${itemsHtml}` : ""}

    <p class="cap sp">Стоимость</p>
    ${moneyRows}
    <div class="total">
      <div><div class="lbl">Итого по заказу</div><div class="num">${money(d.amount)}</div></div>
      <div style="text-align:right;font-size:13px;color:#6a6f8c">
        ${esc(pay.label)}${pay.due > 0 ? `<br />остаток ${esc(money(pay.due))}` : ""}
      </div>
    </div>
    ${courierRows}
    ${paymentsHtml}

    <div class="cta" id="cta">
      <b>Есть вопрос по заказу?</b>
      <p>Напишите — менеджер увидит сообщение и ответит. Срочное лучше по телефону.</p>
      <textarea id="q" placeholder="Например: можно забрать в субботу?" maxlength="1000"></textarea>
      <input id="ph" type="tel" placeholder="Телефон для ответа (необязательно)" maxlength="40" />
      <button id="send" type="button">Отправить вопрос</button>
    </div>
  </div>
  ${footer(company)}
  <script>
    var PHONE = ${jsLit(company.phone)};
    var send = document.getElementById("send");
    if (send) send.addEventListener("click", function () {
      var q = (document.getElementById("q") || {}).value || "";
      if (q.trim().length < 3) { alert("Напишите вопрос — так менеджер быстрее поможет."); return; }
      send.disabled = true;
      send.textContent = "Отправляем…";
      fetch(${jsLit(`/api/order/${token}/ask`)}, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: q, phone: (document.getElementById("ph") || {}).value || "" }),
      })
        .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
        .then(function () {
          document.getElementById("cta").outerHTML =
            '<div class="done"><b>Вопрос отправлен</b>' +
            '<p>Менеджер получил сообщение и ответит вам.</p></div>';
        })
        .catch(function () {
          send.disabled = false;
          send.textContent = "Отправить вопрос";
          alert("Не удалось отправить." + (PHONE ? " Позвоните нам: " + PHONE : ""));
        });
    });
  </script>`;
}
