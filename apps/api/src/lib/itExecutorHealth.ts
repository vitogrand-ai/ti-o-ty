import { prisma } from "../db";
import { itGithubConfig } from "./itTickets";

export async function itExecutionAvailable() {
  const config = itGithubConfig();
  if (!config.enabled)
    return { configured: false, reason: "Исполнитель Codex ещё не настроен" };
  if (config.mode === "github") return { configured: true, reason: "" };
  const setting = await prisma.setting.findUnique({
    where: { key: "it-executor-health" },
  });
  const state = setting?.value as
    | { authenticated?: boolean; lastSeen?: string }
    | undefined;
  if (
    !state?.lastSeen ||
    !Number.isFinite(Date.parse(state.lastSeen)) ||
    Date.now() - Date.parse(state.lastSeen) > 90_000
  )
    return {
      configured: false,
      reason: "Исполнитель Codex на сервере не отвечает",
    };
  if (!state.authenticated)
    return {
      configured: false,
      reason: "На сервере нужен вход в Codex через подписку ChatGPT",
    };
  return { configured: true, reason: "" };
}
