/**
 * Почта: приём по IMAP, отправка по SMTP.
 *
 * Диалог в «Диалогах» — это адрес корреспондента: вся переписка с одним
 * человеком собирается в одну ленту независимо от темы письма. Сюда же
 * попадают уведомления Авито, пока у нас нет ключей их API.
 *
 * Mail.ru пускает по IMAP/SMTP только по «паролю для внешнего приложения» —
 * обычный пароль от ящика не подойдёт.
 *
 * ENV:
 *   MAIL_USER, MAIL_PASSWORD — учётные данные ящика
 *   MAIL_IMAP_HOST, MAIL_IMAP_PORT — приём (imap.mail.ru:993)
 *   MAIL_SMTP_HOST, MAIL_SMTP_PORT — отправка (smtp.mail.ru:465)
 *   MAIL_POLL_SEC — период проверки новых писем, по умолчанию 60
 */
import { ingestIncoming } from "../lib/inbox";
import { log } from "../lib/log";

// Динамический импорт по строке: tsc не требует типы, пока модуль не нужен
const load = (name: string): Promise<any> => import(name);

export const mailConfigured = () =>
  !!(process.env.MAIL_USER && process.env.MAIL_PASSWORD);

/** Адрес из заголовка «Имя <box@mail.ru>» → box@mail.ru. */
function addressOf(from: unknown): { email: string; name: string } {
  const value = from as
    | { value?: { address?: string; name?: string }[]; text?: string }
    | undefined;
  const first = value?.value?.[0];
  const email = (first?.address ?? value?.text ?? "").trim().toLowerCase();
  return { email, name: first?.name?.trim() || email };
}

/** Письмо в «Диалоги»: тема идёт первой строкой, дальше текст. */
async function ingestLetter(parsed: any) {
  const { email, name } = addressOf(parsed.from);
  if (!email) return;
  // Свои же письма (копии исходящих) в инбокс не кладём
  if (email === (process.env.MAIL_USER ?? "").toLowerCase()) return;

  const subject = (parsed.subject ?? "").trim();
  const body = (parsed.text ?? "").trim().slice(0, 4000);
  const text = [subject && `Тема: ${subject}`, body]
    .filter(Boolean)
    .join("\n\n");

  await ingestIncoming({
    channel: "EMAIL",
    externalId: email,
    contactName: name,
    contactHandle: email,
    text: text || "[письмо без текста]",
    externalMessageId: parsed.messageId ?? undefined,
  });
}

/** Один проход: забираем непрочитанные письма из «Входящих». */
async function fetchNew(): Promise<number> {
  const { ImapFlow } = await load("imapflow");
  const { simpleParser } = await load("mailparser");

  const client = new ImapFlow({
    host: process.env.MAIL_IMAP_HOST ?? "imap.mail.ru",
    port: Number(process.env.MAIL_IMAP_PORT) || 993,
    secure: true,
    auth: {
      user: process.env.MAIL_USER,
      pass: process.env.MAIL_PASSWORD,
    },
    logger: false,
  });

  let taken = 0;
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      // Только непрочитанные: прочитанные уже разобраны прошлым проходом
      for await (const msg of client.fetch(
        { seen: false },
        { source: true, uid: true },
      )) {
        const parsed = await simpleParser(msg.source);
        await ingestLetter(parsed);
        // Помечаем прочитанным, чтобы не разбирать письмо повторно
        await client.messageFlagsAdd({ uid: msg.uid }, ["\\Seen"], {
          uid: true,
        });
        taken++;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return taken;
}

/** Ответ клиенту письмом. */
export async function sendEmail(to: string, text: string) {
  if (!mailConfigured()) throw new Error("Почта не настроена (MAIL_USER)");
  const nodemailer = await load("nodemailer");

  const transport = nodemailer.createTransport({
    host: process.env.MAIL_SMTP_HOST ?? "smtp.mail.ru",
    port: Number(process.env.MAIL_SMTP_PORT) || 465,
    secure: true,
    auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD },
  });

  await transport.sendMail({
    from: `Химчистка «Ти-О-Ту» <${process.env.MAIL_USER}>`,
    to,
    subject: "Ти-О-Ту — ответ на ваше обращение",
    text,
  });
}

/** Периодическая проверка почты. */
export function startMailPolling(): void {
  if (!mailConfigured()) return;

  const period = Math.max(30, Number(process.env.MAIL_POLL_SEC) || 60) * 1000;
  const tick = async () => {
    try {
      const n = await fetchNew();
      if (n > 0) log("info", { event: "mailFetched", count: n });
    } catch (err) {
      // Неверный пароль или недоступный IMAP — пишем и ждём следующего круга
      log("error", { event: "mailPollFailed", err: String(err) });
    }
  };

  void tick();
  setInterval(() => void tick(), period).unref?.();
  log("info", { event: "mailPollingStarted", periodSec: period / 1000 });
}
