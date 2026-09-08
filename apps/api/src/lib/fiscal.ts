/**
 * Онлайн-касса (54-ФЗ) — доработка 7, п. 3. Сборка фискальных чеков и их
 * жизненный цикл в БД.
 *
 * Денежная математика и состав позиций чека — целиком в `@crmbase/shared`
 * (`dealAmount`, `buildReceiptItems` и т.п.), здесь эти функции только
 * вызываются, а не переизобретаются (правило проекта «деньги из одного
 * места»). Общение с оператором вынесено в `connectors/atol.ts` — этот файл
 * не знает деталей HTTP-протокола АТОЛ, только что чек можно отправить и
 * опросить.
 *
 * Провайдер `dryrun` — режим черновика по умолчанию: чек собирается и лежит
 * в БД со статусом DRAFT, наружу ничего не уходит. Так модуль можно
 * показывать заказчику ещё до того, как готовы боевые ключи оператора.
 */
import {
  FISCAL_DEFAULTS,
  SETTING_KEYS,
  buildReceiptItems,
  dealAmount,
  dueTotal,
  fiscalSettings,
  normalizePhone,
  paidTotal,
  type FiscalSettings,
} from "@crmbase/shared";
import type { Prisma } from "@prisma/client";
import type { FiscalKind, FiscalReceipt } from "@prisma/client";
import { atolConfigured, atolReport, sendToAtol } from "../connectors/atol";
import type { AtolReceiptPayload } from "../connectors/atol";
import { prisma } from "../db";
import { isFeatureOn } from "./features";
import { log } from "./log";

/** Параметры кассы с умолчаниями (настройки может не быть вовсе). */
export async function getFiscalSettings(): Promise<FiscalSettings> {
  const row = await prisma.setting.findUnique({
    where: { key: SETTING_KEYS.fiscal },
    select: { value: true },
  });
  const parsed = fiscalSettings.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : FISCAL_DEFAULTS;
}

/**
 * Сборка чека и запись в БД.
 *
 * Сумма чека — это сумма конкретной оплаты (`paymentId`), а не сделки: по
 * 54-ФЗ пробивается именно факт расчёта. Без `paymentId` пробиваем весь
 * остаток к оплате — сценарий «закрыть заказ одним чеком», когда оплату
 * заводить отдельно не стали.
 */
export async function createReceipt(params: {
  dealId: string;
  paymentId?: string;
  kind?: FiscalKind;
  author?: string;
}): Promise<FiscalReceipt> {
  const { dealId, paymentId, kind = "SELL", author } = params;

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: {
      id: true,
      amount: true,
      discount: true,
      items: {
        select: {
          quantity: true,
          lineTotal: true,
          itemName: true,
          product: { select: { name: true } },
        },
      },
      payments: { select: { id: true, amount: true } },
      client: { select: { name: true, phone: true, email: true } },
    },
  });
  if (!deal) throw new Error("Заказ не найден");

  const payment = paymentId
    ? deal.payments.find((p) => p.id === paymentId)
    : undefined;
  if (paymentId && !payment) {
    throw new Error("Оплата не относится к этому заказу");
  }
  // Уникальный индекс FiscalReceipt.paymentId защитил бы на записи, но
  // проверяем заранее — так конфликт отдаётся понятным текстом, а не P2002.
  if (paymentId) {
    const existing = await prisma.fiscalReceipt.findUnique({
      where: { paymentId },
    });
    if (existing) throw new Error("По этой оплате чек уже пробит");
  }

  const items = deal.items.map((i) => ({
    name: i.product.name || i.itemName || "Услуга",
    quantity: Number(i.quantity),
    lineTotal: Number(i.lineTotal),
  }));
  const amount = dealAmount(
    items.map((i) => ({ lineTotal: i.lineTotal })),
    Number(deal.discount),
    Number(deal.amount),
  );
  const paid = paidTotal(
    deal.payments.map((p) => ({ amount: Number(p.amount) })),
  );
  const due = dueTotal(amount, paid);
  const receiptAmount = payment ? Number(payment.amount) : due;
  if (receiptAmount <= 0) {
    throw new Error("Нечего пробивать: заказ полностью оплачен");
  }

  const settings = await getFiscalSettings();
  const receiptItems = buildReceiptItems({
    items,
    dealAmount: amount,
    paymentAmount: receiptAmount,
    vat: settings.vat,
    advanceName: settings.advanceName,
  });

  // Email приоритетнее телефона — операторы шлют на него полноценный чек,
  // по СМС на телефон обычно уходит только ссылка.
  const email = deal.client.email?.trim() || "";
  const phone = normalizePhone(deal.client.phone);
  const contact = email || phone || "";
  if (!contact) {
    throw new Error("У клиента нет ни email, ни телефона для отправки чека");
  }

  const payload: AtolReceiptPayload = {
    operation: kind === "SELL_REFUND" ? "sell_refund" : "sell",
    external_id: `${paymentId ?? deal.id}-${Date.now()}`,
    timestamp: formatAtolTimestamp(new Date()),
    receipt: {
      client: {
        ...(email ? { email } : {}),
        ...(!email && phone ? { phone: `+${phone}` } : {}),
      },
      company: {
        email: settings.companyEmail,
        sno: settings.taxSystem,
        inn: process.env.ATOL_COMPANY_INN ?? "",
        payment_address:
          settings.paymentAddress || process.env.ATOL_PAYMENT_ADDRESS || "",
      },
      items: receiptItems.map((it) => ({
        name: it.name,
        price: it.price,
        quantity: it.quantity,
        sum: it.sum,
        measurement_unit: "шт",
        payment_method: "full_payment",
        payment_object: "service",
        vat: { type: it.vat },
      })),
      payments: [{ type: 1, sum: receiptAmount }],
      total: receiptAmount,
    },
  };

  const created = await prisma.fiscalReceipt.create({
    data: {
      dealId: deal.id,
      paymentId: paymentId ?? null,
      kind,
      status: settings.provider === "atol" ? "PENDING" : "DRAFT",
      amount: receiptAmount,
      provider: settings.provider,
      contact,
      payload: payload as unknown as Prisma.InputJsonValue,
      author: author ?? null,
    },
  });

  // dryrun — чек остаётся черновиком, наружу ничего не уходит намеренно.
  if (settings.provider !== "atol") return created;
  return sendToOperator(created);
}

/** Часовой пояс не передаём — АТОЛ принимает локальное время без него. */
function formatAtolTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** Отправка уже созданного чека оператору — общая часть create/retry. */
async function sendToOperator(receipt: FiscalReceipt): Promise<FiscalReceipt> {
  if (!atolConfigured()) {
    return prisma.fiscalReceipt.update({
      where: { id: receipt.id },
      data: {
        status: "ERROR",
        provider: "atol",
        error: "АТОЛ не настроен: не заданы ключи в окружении сервера",
      },
    });
  }

  try {
    const payload = receipt.payload as unknown as AtolReceiptPayload;
    const { uuid } = await sendToAtol(payload);
    return await prisma.fiscalReceipt.update({
      where: { id: receipt.id },
      data: {
        status: "PENDING",
        provider: "atol",
        externalId: uuid,
        error: null,
      },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log("warn", {
      event: "fiscal.send.failed",
      receiptId: receipt.id,
      err: reason,
    });
    return prisma.fiscalReceipt.update({
      where: { id: receipt.id },
      data: { status: "ERROR", provider: "atol", error: reason },
    });
  }
}

/**
 * Повторная отправка чека оператору — кнопка «Повторить» на чеке в ERROR,
 * либо DRAFT после того, как владелец переключил провайдера с dryrun на atol.
 */
export async function sendReceipt(id: string): Promise<FiscalReceipt> {
  const receipt = await prisma.fiscalReceipt.findUnique({ where: { id } });
  if (!receipt) throw new Error("Чек не найден");
  if (receipt.status === "DONE") return receipt; // уже фискализирован — повторять нечего
  if (receipt.status === "PENDING") {
    throw new Error("Чек уже отправлен оператору, дождитесь ответа");
  }

  const settings = await getFiscalSettings();
  if (settings.provider !== "atol") {
    // Провайдер снова dryrun: отправлять некуда, но статус приводим в порядок
    return prisma.fiscalReceipt.update({
      where: { id },
      data: { status: "DRAFT", provider: settings.provider, error: null },
    });
  }

  return sendToOperator(receipt);
}

/**
 * Опрос статуса у оператора. Имеет смысл только для PENDING — остальные
 * статусы уже финальны для этой попытки отправки.
 */
export async function refreshReceipt(id: string): Promise<FiscalReceipt> {
  const receipt = await prisma.fiscalReceipt.findUnique({ where: { id } });
  if (!receipt) throw new Error("Чек не найден");
  if (receipt.status !== "PENDING") return receipt;
  if (!receipt.externalId) {
    return prisma.fiscalReceipt.update({
      where: { id },
      data: {
        status: "ERROR",
        error: "Нет номера документа у оператора — повторите отправку",
      },
    });
  }

  try {
    const report = await atolReport(receipt.externalId);
    if (report.status === "PENDING") return receipt; // оператор ещё фискализирует

    if (report.status === "ERROR") {
      return await prisma.fiscalReceipt.update({
        where: { id },
        data: {
          status: "ERROR",
          error: report.error ?? "Оператор отказал в фискализации",
          response: report as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return await prisma.fiscalReceipt.update({
      where: { id },
      data: {
        status: "DONE",
        fiscalNumber: report.fiscalNumber ?? null,
        fiscalSign: report.fiscalSign ?? null,
        ofdUrl: report.ofdUrl ?? null,
        error: null,
        response: report as unknown as Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    // Сетевая ошибка опроса — временная, статус не трогаем, просто пробуем позже
    log("warn", {
      event: "fiscal.refresh.failed",
      receiptId: id,
      err: err instanceof Error ? err.message : String(err),
    });
    return receipt;
  }
}

/**
 * Автопробитие чека после внесения оплаты — вызывается из роута оплат.
 * Ошибки здесь не должны ронять саму оплату: заказчику важнее, чтобы деньги
 * записались в CRM, чем чтобы чек ушёл синхронно. Неудачу видно в журнале
 * кассы со статусом ERROR, её можно отправить повторно вручную.
 */
export async function autoReceiptForPayment(paymentId: string): Promise<void> {
  try {
    if (!(await isFeatureOn("fiscal"))) return;
    const settings = await getFiscalSettings();
    if (!settings.autoOnPayment) return;

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: { dealId: true },
    });
    if (!payment) return;

    await createReceipt({ dealId: payment.dealId, paymentId });
  } catch (err) {
    log("warn", {
      event: "fiscal.autoReceipt.failed",
      paymentId,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}
