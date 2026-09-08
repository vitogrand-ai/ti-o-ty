/**
 * Заявки с сайта ti-o-ty.ru.
 *
 * Раньше форма на сайте никуда не вела: человек оставлял телефон, а в CRM
 * заявка не появлялась — значит, не попадала ни в «Диалоги», ни в статистику
 * скорости ответа, ни в отдачу источников. Теперь заявка заводит обычный
 * входящий диалог и живёт по тем же правилам, что письмо или сообщение в
 * мессенджере.
 *
 * Две точки входа:
 *  - POST /api/lead — своя форма (JSON). Авторизации нет намеренно: форма
 *    открыта миру, а секрет в JavaScript страницы всё равно виден. Вместо него
 *    honeypot, ограничение частоты по IP и жёсткие лимиты длины полей.
 *  - POST /api/lead/hook/:secret — вебхук конструктора сайта (Tilda и
 *    подобные). Конструктор шлёт данные со своих серверов, поэтому здесь
 *    наоборот: защита секретом в адресе, без honeypot и без лимита по IP —
 *    иначе поток заявок в час пик обрубится, ведь адрес у всех запросов один.
 */
import { SITE_SOURCE_NAME, formatPhone, siteLeadInput } from "@crmbase/shared";
import { Hono } from "hono";
import { prisma } from "../db";
import { ingestIncoming } from "../lib/inbox";
import { log } from "../lib/log";
import { allowHit, clientIp } from "../lib/rateLimit";
import { type SiteLead, mapFormLead } from "../lib/siteLead";
import { checkWebhookSecret } from "../lib/webhookAuth";

export const publicLead = new Hono();

/** Не больше 5 заявок с одного адреса за 10 минут. */
const MAX_PER_IP = 5;
const WINDOW_MS = 10 * 60_000;

/**
 * Источник «Сайт» — чтобы заявки с лендинга считались в отдаче каналов.
 * Заводим при первой заявке, если в справочнике его ещё нет.
 */
async function siteSourceId(): Promise<string | null> {
  const found = await prisma.leadSource.findFirst({
    where: { name: SITE_SOURCE_NAME },
    select: { id: true },
  });
  if (found) return found.id;
  const created = await prisma.leadSource
    .create({ data: { name: SITE_SOURCE_NAME, color: "#3d47f0" } })
    .catch(() => null);
  return created?.id ?? null;
}

/**
 * Завести заявку как входящий диалог. Возвращает false, если телефон не похож
 * на телефон, — звонить всё равно некуда, а мусорный диалог мешает работать.
 */
async function createSiteLead(a: SiteLead): Promise<boolean> {
  const digits = a.phone.replace(/\D/g, "");
  if (digits.length < 10) return false;

  const name = (a.name ?? "").trim();
  const text = [
    "Заявка с сайта",
    name ? `Имя: ${name}` : "",
    `Телефон: ${formatPhone(a.phone)}`,
    a.item ? `Изделие: ${a.item}` : "",
    a.comment ? `Комментарий: ${a.comment}` : "",
    a.page ? `Страница: ${a.page}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  // Заявка с сайта — обычное входящее в «Диалогах»: привязка к клиенту по
  // телефону, учёт лида и скорость ответа работают без отдельной ветки кода.
  const { convo } = await ingestIncoming({
    channel: "WEB",
    externalId: `site:${digits}`,
    contactName: name || `Заявка с сайта ${formatPhone(a.phone)}`,
    contactHandle: a.phone,
    text,
  });

  // Источник проставляем только новому диалогу: у давнего клиента канал
  // привлечения уже определён, и перебивать его заявкой с сайта нельзя.
  const sourceId = await siteSourceId();
  if (sourceId) {
    await prisma.conversation
      .updateMany({
        where: { id: convo.id, sourceId: null },
        data: { sourceId },
      })
      .catch(() => {});
  }
  return true;
}

publicLead.post("/", async (c) => {
  const ip = clientIp((h) => c.req.header(h));
  if (!allowHit(`lead:${ip}`, MAX_PER_IP, WINDOW_MS)) {
    return c.json({ error: "Слишком много заявок. Позвоните нам." }, 429);
  }

  const parsed = siteLeadInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "Проверьте телефон и попробуйте снова" }, 400);
  }
  const input = parsed.data;

  // Ловушка для ботов: поле скрыто в вёрстке, человек его не видит.
  // Отвечаем «ок», чтобы бот не подбирал обход.
  if ((input.company ?? "").trim() !== "") {
    log("info", { event: "siteLeadHoneypot", ip });
    return c.json({ ok: true });
  }

  const ok = await createSiteLead({
    name: input.name,
    phone: input.phone,
    comment: input.comment,
    item: input.item,
    page: input.page,
  });
  if (!ok) {
    return c.json({ error: "Проверьте телефон и попробуйте снова" }, 400);
  }

  return c.json({ ok: true }, 201);
});

// ─────────────────── Вебхук конструктора сайта ───────────────────

/**
 * Приём заявок из конструктора сайта.
 *
 * Tilda и её аналоги шлют форму как `application/x-www-form-urlencoded`, а при
 * нажатии «Проверить» в настройках — пустой тестовый запрос. И то и другое
 * должно получить 200: на ошибку конструктор ругается и отключает вебхук.
 */
publicLead.post("/hook/:secret", async (c) => {
  const provided = c.req.header("X-Webhook-Secret") ?? c.req.param("secret");
  if (!checkWebhookSecret(process.env.SITE_FORM_SECRET, provided)) {
    return c.json({ error: "forbidden" }, 403);
  }

  // Тело бывает и формой, и JSON. Выбираем по заголовку: parseBody на
  // JSON-теле вернёт пустой объект, а не ошибку, и «запасная» ветка молча не
  // сработала бы.
  const isJson = (c.req.header("content-type") ?? "").includes("json");
  const raw = isJson
    ? await c.req.json().catch(() => ({}))
    : await c.req.parseBody().catch(() => ({}));

  const lead = mapFormLead(raw as Record<string, unknown>);
  if (!lead) {
    // Тестовый запрос из настроек конструктора или форма без телефона
    log("info", {
      event: "siteFormSkipped",
      keys: Object.keys(raw).join(","),
    });
    return c.json({ ok: true });
  }

  const created = await createSiteLead(lead);
  if (!created) log("info", { event: "siteFormBadPhone" });
  // Всегда ровно 200: проверка вебхука в конструкторе признаёт успехом только
  // его, а на другой код ругается и предлагает отключить интеграцию.
  return c.json({ ok: true });
});
