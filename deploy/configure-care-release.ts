// Настройка утверждённых этапов. Не отправляет сообщения и не меняет историю заказов.
import { prisma } from "../apps/api/src/db";
import { CARE_KEY, careSettings } from "../packages/shared/src/index";

const previous = await prisma.setting.findUnique({ where: { key: CARE_KEY } });
const old = (previous?.value as Record<string, unknown>) ?? {};
const stageNames = {
  acceptedStageId: "Приёмка изделия",
  readyStageId: "Выдача заказа",
  assessmentStageId: "Оценка работ",
  waitingStageId: "Ждун",
};
const stages: Record<string, string> = {};
for (const [key, name] of Object.entries(stageNames)) {
  const matches = await prisma.stage.findMany({ where: { name }, select: { id: true } });
  if (matches.length !== 1) throw new Error(`Этап «${name}» требует ручного сопоставления`);
  stages[key] = matches[0]!.id;
}
const value = careSettings.parse({
  ...old, ...stages, enabled: true,
  sendEnabled: process.env.RELEASE_CARE_SEND === "true",
});
await prisma.setting.upsert({ where: { key: CARE_KEY }, create: { key: CARE_KEY, value }, update: { value } });
console.log(JSON.stringify({ careEnabled: value.enabled, sendEnabled: value.sendEnabled, stages }));
await prisma.$disconnect();
