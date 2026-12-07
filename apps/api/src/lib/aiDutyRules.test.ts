import { describe, expect, test } from "bun:test";
import { DEFAULT_AI_DUTY, isOffHours } from "@crmbase/shared";
import {
  AI_AUTHOR,
  dutyConfigured,
  dutyDecision,
  humanPause,
  isFirstDutyReply,
  mergeAiDuty,
  needsHuman,
  splitReply,
} from "./aiDutyRules";

const first = { ...DEFAULT_AI_DUTY, mode: "first" as const };
const full = { ...DEFAULT_AI_DUTY, mode: "full" as const, maxPerDialog: 2 };
const inMsg = (text: string) => ({ direction: "IN" as const, text });
const ai = (text = "ответ") => ({
  direction: "OUT" as const,
  text,
  author: AI_AUTHOR,
});
const human = (text = "ответ") => ({
  direction: "OUT" as const,
  text,
  author: "Анна",
});

describe("dutyDecision", () => {
  test("выключенный режим молчит", () => {
    expect(dutyDecision([inMsg("Привет")], DEFAULT_AI_DUTY).reply).toBe(false);
  });

  test("первое обращение — отвечаем", () => {
    expect(dutyDecision([inMsg("Сколько стоит чистка кед?")], first)).toEqual({
      reply: true,
      reason: "первое обращение",
    });
  });

  test("режим «первый ответ» после любого исходящего молчит", () => {
    const res = dutyDecision([inMsg("Привет"), ai(), inMsg("А ещё?")], first);
    expect(res.reply).toBe(false);
  });

  test("последнее слово наше — ждём клиента", () => {
    expect(dutyDecision([inMsg("Привет"), human()], full).reply).toBe(false);
  });

  test("фото без текста оставляем человеку", () => {
    expect(dutyDecision([inMsg("")], full).reply).toBe(false);
  });

  test("пустой диалог", () => {
    expect(dutyDecision([], full).reply).toBe(false);
  });

  test("жалоба — молчим и оставляем администратору", () => {
    const res = dutyDecision([inMsg("Вы испортили мои кроссовки!")], full);
    expect(res).toEqual({ reply: false, reason: "порча или потеря вещи" });
  });

  test("без галочки escalate отвечает и на тяжёлую тему", () => {
    const cfg = { ...full, escalate: false };
    expect(dutyDecision([inMsg("Верните деньги")], cfg).reply).toBe(true);
  });

  test("лимит ответов ИИ, ответ из двух частей — один ответ", () => {
    const msgs = [inMsg("1"), ai(), ai(), inMsg("2"), ai(), inMsg("3")];
    expect(dutyDecision(msgs, full).reason).toBe("исчерпан лимит 2");
  });

  test("ответ человека сбрасывает счётчик", () => {
    const msgs = [inMsg("1"), ai(), ai(), human(), inMsg("2")];
    expect(dutyDecision(msgs, full)).toEqual({
      reply: true,
      reason: "ответ 1 из 2",
    });
  });
});

describe("needsHuman", () => {
  test("узнаёт тяжёлые темы", () => {
    expect(needsHuman("верните деньги")).toBe(
      "деньги, претензия или юридический вопрос",
    );
    expect(needsHuman("Результат не устроил")).toBe("жалоба клиента");
    expect(needsHuman("Хочу отменить заказ")).toBe("отмена заказа");
  });

  test("обычный вопрос — не тяжёлая тема", () => {
    expect(needsHuman("Почистите белые кеды к субботе?")).toBeNull();
  });
});

describe("вспомогательные правила", () => {
  test("первый ответ дежурного", () => {
    expect(isFirstDutyReply([inMsg("1"), human()])).toBe(true);
    expect(isFirstDutyReply([inMsg("1"), ai()])).toBe(false);
  });

  test("короткий ответ не делим, длинный — на две части", () => {
    expect(splitReply("Коротко.")).toEqual(["Коротко."]);
    const long = `${"а".repeat(120)}\n\n${"б".repeat(80)}\n\n${"в".repeat(20)}`;
    const parts = splitReply(long);
    expect(parts).toHaveLength(2);
    expect(parts[1]).toContain("в");
  });

  test("длинный текст без абзацев не делим", () => {
    expect(splitReply("а".repeat(300))).toHaveLength(1);
  });

  test("пауза растёт с длиной, но не больше 10 с", () => {
    expect(humanPause("")).toBe(1500);
    expect(humanPause("а".repeat(1000))).toBe(10_000);
  });

  test("настройки: мусор даёт умолчания", () => {
    expect(mergeAiDuty(null)).toEqual(DEFAULT_AI_DUTY);
    expect(mergeAiDuty([1])).toEqual(DEFAULT_AI_DUTY);
    expect(mergeAiDuty({ mode: "нет такого" })).toEqual(DEFAULT_AI_DUTY);
    expect(mergeAiDuty({ mode: "full" }).mode).toBe("full");
  });

  test("дежурство требует режим и хотя бы один канал", () => {
    expect(dutyConfigured(full)).toBe(false);
    expect(dutyConfigured({ ...full, channels: ["WHATSAPP"] })).toBe(true);
  });
});

describe("isOffHours (МСК, 10–20)", () => {
  // 07:00 UTC = 10:00 МСК, 16:59 UTC = 19:59 МСК
  test("рабочее время", () => {
    expect(isOffHours(new Date("2026-12-07T07:00:00Z"), DEFAULT_AI_DUTY)).toBe(
      false,
    );
    expect(isOffHours(new Date("2026-12-07T16:59:00Z"), DEFAULT_AI_DUTY)).toBe(
      false,
    );
  });

  test("вечер и ночь — дежурит ИИ", () => {
    expect(isOffHours(new Date("2026-12-07T17:00:00Z"), DEFAULT_AI_DUTY)).toBe(
      true,
    );
    expect(isOffHours(new Date("2026-12-07T23:30:00Z"), DEFAULT_AI_DUTY)).toBe(
      true,
    );
  });

  test("выходные целиком — только по галочке", () => {
    // 2026-12-12 — суббота, 12:00 МСК
    const sat = new Date("2026-12-12T09:00:00Z");
    expect(isOffHours(sat, DEFAULT_AI_DUTY)).toBe(false);
    expect(isOffHours(sat, { ...DEFAULT_AI_DUTY, weekends: true })).toBe(true);
  });

  test("смена через полночь", () => {
    const night = { ...DEFAULT_AI_DUTY, startHour: 22, endHour: 6 };
    expect(isOffHours(new Date("2026-12-07T20:00:00Z"), night)).toBe(false);
    expect(isOffHours(new Date("2026-12-07T09:00:00Z"), night)).toBe(true);
  });
});
