/**
 * Реестр коннекторов каналов «Диалогов»: единая точка, чтобы узнать статус
 * канала и отправить в него исходящее сообщение.
 *
 * Каналы без коннектора («другое») остаются в CRM как история —
 * сообщение сохраняется, но наружу не уходит.
 */
import type { ChannelType } from "@crmbase/shared";
import { messengerHealth } from "../lib/messengerHealth";
import { startMessengerMonitor } from "./monitor";
import { avitoConfigured, sendAvito, startAvitoPolling } from "./avito";
import { mailConfigured, sendEmail, startMailPolling } from "./email";
import { maxConfigured, sendMax, startMaxPolling } from "./max";
import {
  registerTelegramWebhook,
  sendTelegram,
  startTelegramPolling,
  telegramConfigured,
  telegramWebhookMode,
} from "./telegram";
import { sendVk, startVkPolling, vkConfigured } from "./vk";
import {
  sendWazzup,
  sendWazzupInstagram,
  wazzupConfigured,
} from "./wazzup";

export interface ChannelConnector {
  /** Заданы ли ключи канала */
  isConfigured: () => boolean;
  /** Отправка исходящего (если канал её поддерживает) */
  send?: (
    externalId: string,
    text: string,
  ) => Promise<void | { externalId?: string }>;
  /** Как канал принимает входящие — показываем в настройках */
  intake: "poll" | "webhook" | "none";
}

export const CONNECTORS: Record<ChannelType, ChannelConnector> = {
  TELEGRAM: {
    isConfigured: () => telegramConfigured() || wazzupConfigured(),
    send: sendTelegram,
    intake: telegramWebhookMode() ? "webhook" : "poll",
  },
  WHATSAPP: {
    isConfigured: wazzupConfigured,
    send: sendWazzup,
    intake: "webhook",
  },
  // Директ и комментарии Instagram приходят тем же вебхуком, что и WhatsApp
  INSTAGRAM: {
    isConfigured: wazzupConfigured,
    send: sendWazzupInstagram,
    intake: "webhook",
  },
  AVITO: { isConfigured: avitoConfigured, send: sendAvito, intake: "poll" },
  VK: { isConfigured: vkConfigured, send: sendVk, intake: "poll" },
  MAX: {
    isConfigured: maxConfigured,
    send: sendMax,
    intake: process.env.MAX_BOT_TOKEN ? "poll" : "webhook",
  },
  EMAIL: { isConfigured: mailConfigured, send: sendEmail, intake: "poll" },
  // Заявки с форм сайта приходят вебхуком, отвечать в этот канал некуда
  WEB: { isConfigured: () => true, intake: "webhook" },
  // Телефония шлёт события звонков вебхуком /api/inbox/call (fail-closed)
  CALL: {
    isConfigured: () => !!process.env.CALL_WEBHOOK_SECRET,
    intake: "webhook",
  },
  OTHER: { isConfigured: () => false, intake: "none" },
};

/** Статус каналов для страницы настроек. */
export function channelsStatus() {
  return Object.entries(CONNECTORS).map(([channel, c]) => ({
    channel: channel as ChannelType,
    configured: c.isConfigured(),
    canSend: !!c.send,
    intake: c.intake,
    health: messengerHealth(channel),
  }));
}

/**
 * Запуск приёма по всем настроенным каналам. Вызывается один раз при старте
 * API; каналы, у которых нет ключей, просто не поднимаются.
 */
export function startConnectors(): void {
  startTelegramPolling();
  startVkPolling();
  startMailPolling();
  startAvitoPolling();
  startMaxPolling();
  // Каналы на вебхуках — сообщаем им наш публичный адрес
  startMessengerMonitor();
  void registerTelegramWebhook();
}
