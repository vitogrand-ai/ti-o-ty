import { describe, expect, test } from "bun:test";
import { mapFormLead } from "./siteLead";

describe("mapFormLead", () => {
  test("обычная форма Tilda", () => {
    expect(
      mapFormLead({
        Name: "Мария",
        Phone: "+7 931 228-68-78",
        comment: "Белые кроссовки, есть жёлтые разводы",
        formname: "Форма в подвале",
        referer: "https://ti-o-ty.ru/",
        tranid: "123456:7890",
      }),
    ).toEqual({
      name: "Мария",
      phone: "+7 931 228-68-78",
      item: undefined,
      comment: "Белые кроссовки, есть жёлтые разводы",
      page: "https://ti-o-ty.ru/ · Форма в подвале",
    });
  });

  test("русские названия полей", () => {
    const lead = mapFormLead({
      Имя: "Пётр",
      Телефон: "89312286878",
      Изделие: "сумка Furla",
      Комментарий: "порвалась ручка",
    });
    expect(lead?.name).toBe("Пётр");
    expect(lead?.phone).toBe("89312286878");
    expect(lead?.item).toBe("сумка Furla");
    expect(lead?.comment).toBe("порвалась ручка");
  });

  test("без телефона — заявки нет (тестовый запрос конструктора)", () => {
    expect(mapFormLead({ test: "test" })).toBeNull();
    expect(mapFormLead({})).toBeNull();
  });

  test("незнакомые поля не теряются — уходят в комментарий с подписью", () => {
    const lead = mapFormLead({
      phone: "9312286878",
      comment: "срочно",
      "удобное время": "после 18",
      промокод: "TIO10",
    });
    expect(lead?.comment).toBe(
      "срочно; удобное время: после 18; промокод: TIO10",
    );
  });

  test("свой текст клиента идёт первым, без подписи поля", () => {
    const lead = mapFormLead({
      tel: "9312286878",
      message: "перезвоните вечером",
      этаж: "3",
    });
    expect(lead?.comment?.startsWith("перезвоните вечером")).toBe(true);
  });

  test("служебные поля Tilda в комментарий не попадают", () => {
    const lead = mapFormLead({
      phone: "9312286878",
      formid: "form123",
      cookies: "…",
      "tildaspec-formname": "Хедер",
      COOKIES: "…",
    });
    expect(lead?.comment).toBeUndefined();
    expect(lead?.page).toBe("Хедер");
  });

  test("нестроковые значения игнорируются, а не ломают разбор", () => {
    const lead = mapFormLead({
      phone: "9312286878",
      checkbox: ["a", "b"],
      count: 3,
      agree: true,
    });
    expect(lead?.phone).toBe("9312286878");
    expect(lead?.comment).toBeUndefined();
  });

  test("длинный комментарий обрезается", () => {
    const lead = mapFormLead({
      phone: "9312286878",
      comment: "я".repeat(3000),
    });
    expect(lead?.comment?.length).toBe(1000);
  });

  test("пустые значения не создают мусорных строк", () => {
    const lead = mapFormLead({ phone: "9312286878", name: "  ", повод: "   " });
    expect(lead?.name).toBeUndefined();
    expect(lead?.comment).toBeUndefined();
  });
});
