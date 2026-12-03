/** Состояние проверок без ключей, номеров и текста переписки. */
export interface MessengerHealth {
  status: "ok" | "warning" | "error" | "unknown";
  checkedAt: string | null;
  issue: string;
  action: string;
}

const states = new Map<string, MessengerHealth>();
const intake = new Map<string, { lastSuccess: number; failed: boolean }>();

export function intakeStarted(channel: string) {
  intake.set(channel, { lastSuccess: Date.now(), failed: false });
}

export function intakeResult(channel: string, success: boolean) {
  const previous = intake.get(channel);
  intake.set(channel, {
    lastSuccess: success ? Date.now() : (previous?.lastSuccess ?? Date.now()),
    failed: !success,
  });
}

export function setMessengerHealth(channel: string, health: MessengerHealth) {
  states.set(channel, health);
}

export function messengerHealth(
  channel: string,
  now = Date.now(),
): MessengerHealth | undefined {
  if (!["TELEGRAM", "WHATSAPP", "MAX"].includes(channel)) return undefined;
  const health = states.get(channel);
  if (!health)
    return {
      status: "unknown",
      checkedAt: null,
      issue: "Проверка ещё не завершена",
      action: "Повторите проверку через минуту",
    };
  if (!health.checkedAt || now - Date.parse(health.checkedAt) > 180_000)
    return {
      ...health,
      status: "error",
      issue: "Проверка связи не обновляется",
      action: "Проверьте службу tiocrm-api и её журнал",
    };
  const receiver = intake.get(channel);
  if (receiver && (receiver.failed || now - receiver.lastSuccess > 120_000))
    return {
      ...health,
      status: "error",
      issue: "Сбой приёма сообщений",
      action:
        "CRM повторяет приём автоматически. Если сбой остаётся, проверьте журнал tiocrm-api",
    };
  return health;
}

/** Переводим статусы провайдера в действие оператора. */
export function wazzupStateAction(state: string): string {
  if (["qr", "qridle", "unauthorized"].includes(state))
    return "Подключите канал заново в кабинете Wazzup: отсканируйте QR-код";
  if (["notEnoughMoney", "not_enough_money"].includes(state))
    return "Проверьте оплату канала в кабинете Wazzup";
  if (state === "blocked")
    return "Проверьте блокировку канала в кабинете Wazzup и обратитесь в поддержку";
  return "Проверьте состояние канала в кабинете Wazzup";
}
