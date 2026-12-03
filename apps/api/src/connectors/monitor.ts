import type { MessengerHealth } from "../lib/messengerHealth";
import {
  messengerHealth,
  setMessengerHealth,
  wazzupStateAction,
} from "../lib/messengerHealth";
import { log } from "../lib/log";
import { prisma } from "../db";
import {
  checkTelegramConnection,
  telegramConfigured,
  telegramWebhookMode,
} from "./telegram";
import {
  registerWazzupWebhook,
  wazzupCall,
  wazzupChannels,
  wazzupConfigured,
} from "./wazzup";

const CHANNELS = ["TELEGRAM", "WHATSAPP", "MAX"] as const;
let running: Promise<void> | undefined;
let started = false;

function save(
  channel: string,
  status: MessengerHealth["status"],
  issue: string,
  action = "",
) {
  setMessengerHealth(channel, {
    status,
    issue,
    action,
    checkedAt: new Date().toISOString(),
  });
}

async function checkWazzup() {
  if (!wazzupConfigured()) return;
  const channels = await wazzupChannels();
  let hookIssue = "";
  const base = process.env.PUBLIC_API_URL;
  const secret = process.env.INBOX_WEBHOOK_SECRET;
  if (!base || !secret)
    hookIssue = "Не заданы публичный адрес или секрет приёма";
  else {
    const expected = `${base.replace(/\/$/, "")}/api/inbox/wazzup?secret=${encodeURIComponent(secret)}`;
    const hook = await wazzupCall<{
      webhooksUri?: string;
      subscriptions?: {
        messagesAndStatuses?: boolean;
        channelsUpdates?: boolean;
      };
    }>("/webhooks");
    if (
      hook?.webhooksUri !== expected ||
      !hook?.subscriptions?.messagesAndStatuses ||
      !hook?.subscriptions?.channelsUpdates
    ) {
      await registerWazzupWebhook();
      const verified = await wazzupCall<{
        webhooksUri?: string;
        subscriptions?: {
          messagesAndStatuses?: boolean;
          channelsUpdates?: boolean;
        };
      }>("/webhooks");
      if (
        verified?.webhooksUri !== expected ||
        !verified?.subscriptions?.messagesAndStatuses ||
        !verified?.subscriptions?.channelsUpdates
      )
        hookIssue = "Wazzup не подтвердил адрес доставки";
    }
  }
  for (const [channel, transport, selected] of [
    ["WHATSAPP", "whatsapp", process.env.WAZZUP_CHANNEL_ID],
    ["TELEGRAM", "tgapi", process.env.WAZZUP_TG_CHANNEL_ID],
    ["MAX", "max", process.env.WAZZUP_MAX_CHANNEL_ID],
  ] as const) {
    if (
      channel === "MAX" &&
      process.env.MAX_BOT_TOKEN &&
      !channels.some((c) => c.transport === transport)
    )
      continue;
    const matches = channels.filter(
      (c) =>
        c.transport === transport && (!selected || c.channelId === selected),
    );
    if (hookIssue)
      save(
        channel,
        "error",
        hookIssue,
        "Проверьте настройки сервера и повторите проверку",
      );
    else if (!matches.length)
      save(
        channel,
        "error",
        `В Wazzup нет настроенного канала ${transport}`,
        "Подключите канал в кабинете Wazzup",
      );
    else if (!matches.some((c) => c.state === "active")) {
      const states = [...new Set(matches.map((c) => c.state))];
      save(
        channel,
        "error",
        `Wazzup: ${states.join(", ")}`,
        states.map(wazzupStateAction).join(". "),
      );
    } else save(channel, "ok", "API канала доступен; адрес доставки проверен");
  }
}

async function checkAll() {
  if (wazzupConfigured()) {
    try {
      await checkWazzup();
    } catch {
      for (const channel of CHANNELS)
        save(
          channel,
          "error",
          "Не удалось проверить Wazzup",
          "Проверьте ключ Wazzup, сеть сервера и повторите проверку",
        );
    }
  } else {
    save(
      "WHATSAPP",
      "error",
      "Wazzup не настроен",
      "Задайте ключ Wazzup на сервере",
    );
    if (!telegramConfigured())
      save(
        "TELEGRAM",
        "error",
        "Telegram не настроен",
        "Подключите бота или канал Wazzup",
      );
    if (!process.env.MAX_BOT_TOKEN)
      save(
        "MAX",
        "error",
        "MAX не настроен",
        "Подключите бота или канал Wazzup",
      );
  }
  if (telegramConfigured()) {
    const wazzup = wazzupConfigured() ? messengerHealth("TELEGRAM") : undefined;
    try {
      await checkTelegramConnection();
      // Проверяем подключения из диалогов: событие подключения могло прийти до запуска CRM.
      const connections = await prisma.conversation.findMany({
        where: { channel: "TELEGRAM", tgBusinessConnId: { not: null } },
        distinct: ["tgBusinessConnId"],
        select: { tgBusinessConnId: true },
        take: 20,
      });
      const rights = await Promise.allSettled(
        connections.map((connection) =>
          checkTelegramConnection(connection.tgBusinessConnId!),
        ),
      );
      const failed = rights.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") {
        const reason = String(failed.reason);
        const issue = reason.includes("выключено право ответа")
          ? "У бизнес-бота Telegram выключено право ответа"
          : reason.includes("Бизнес-бот Telegram отключён")
            ? "Бизнес-бот Telegram отключён"
            : "Не удалось проверить права бизнес-бота Telegram";
        save(
          "TELEGRAM",
          "error",
          issue,
          "В Telegram → Настройки → Telegram для бизнеса → Чат-боты проверьте бота, право ответа и доступ к чатам" +
            (wazzup && wazzup.status !== "ok"
              ? `. ${wazzup.issue}. ${wazzup.action}`
              : ""),
        );
      } else if (wazzup && wazzup.status !== "ok")
        save(
          "TELEGRAM",
          "warning",
          `Бот доступен. ${wazzup.issue}`,
          wazzup.action,
        );
      else
        save(
          "TELEGRAM",
          "ok",
          `API бота доступен; приём: ${telegramWebhookMode() ? "вебхук" : "опрос"}`,
        );
    } catch {
      save(
        "TELEGRAM",
        wazzup?.status === "ok" ? "warning" : "error",
        "Не удалось проверить бота или права бизнес-подключения",
        "Проверьте сеть и прокси сервера. В Telegram для бизнеса проверьте бота, право ответа и доступ к чатам",
      );
    }
  }
  if (process.env.MAX_BOT_TOKEN) {
    try {
      const response = await fetch(
        `${process.env.MAX_API_URL ?? "https://platform-api2.max.ru"}/me`,
        {
          headers: { Authorization: process.env.MAX_BOT_TOKEN },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok) throw new Error();
      save("MAX", "ok", "API бота MAX доступен");
    } catch {
      save(
        "MAX",
        "error",
        "API бота MAX недоступен",
        "Проверьте токен MAX и сеть сервера",
      );
    }
  }
}

/** Одна проверка на всех операторов; повторный запрос не создаёт параллельную работу. */
export function checkMessengers(): Promise<void> {
  if (!running) {
    const before = new Map(
      CHANNELS.map((channel) => [channel, messengerHealth(channel)]),
    );
    // Сравниваем только итог: промежуточный статус Wazzup не является восстановлением Telegram.
    running = checkAll()
      .then(() => {
        for (const channel of CHANNELS) {
          const previous = before.get(channel);
          const current = messengerHealth(channel);
          if (
            current &&
            (previous?.status !== current.status ||
              previous?.issue !== current.issue ||
              previous?.action !== current.action)
          )
            log(current.status === "error" ? "error" : "info", {
              event: "messengerHealthChanged",
              channel,
              ...current,
            });
        }
      })
      .finally(() => {
        running = undefined;
      });
  }
  return running;
}

export function startMessengerMonitor() {
  if (started) return;
  started = true;
  const run = () => {
    void checkMessengers().catch(() =>
      log("error", { event: "messengerMonitorFailed" }),
    );
  };
  run();
  setInterval(run, 60_000).unref();
}
