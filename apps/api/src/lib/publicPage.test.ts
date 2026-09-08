import { describe, expect, test } from "bun:test";
import { companySettings } from "@crmbase/shared";
import {
  day,
  dayMaybeTime,
  dayTime,
  errorBody,
  esc,
  footer,
  jsLit,
  money,
  page,
} from "./publicPage";

const COMPANY = companySettings.parse({
  name: "Ти-О-Ту",
  phone: "+7 (931) 228-68-78",
  address: "СПб, Лиговский пр., 48",
});

describe("esc", () => {
  // Страница собирается конкатенацией строк, поэтому экранирование здесь —
  // граница безопасности, а не косметика: имя клиента приходит извне.
  test("вырезает разметку из пользовательских данных", () => {
    expect(esc('<script>alert("x")</script>')).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
  });

  test("амперсанд экранируется первым — без двойного экранирования", () => {
    expect(esc("Кроссовки & Сумки")).toBe("Кроссовки &amp; Сумки");
    expect(esc("&lt;")).toBe("&amp;lt;");
  });

  test("null и undefined превращаются в пустую строку", () => {
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });
});

describe("jsLit", () => {
  test("строка пригодна для вставки внутрь <script>", () => {
    expect(jsLit("Ти-О-Ту")).toBe('"Ти-О-Ту"');
  });

  test("закрывающий тег не разрывает скрипт", () => {
    expect(jsLit("</script>")).toBe('"\\u003c/script>"');
    expect(jsLit("</script>")).not.toContain("</script>");
  });

  test("кавычки внутри значения не ломают литерал", () => {
    expect(jsLit('он сказал "да"')).toBe('"он сказал \\"да\\""');
  });
});

describe("money", () => {
  test("рубли без копеек, с неразрывными разделителями", () => {
    expect(money(3500).endsWith("₽")).toBe(true);
    expect(money(3500).replace(/\s/g, " ")).toBe("3 500 ₽");
  });

  test("копейки округляются", () => {
    expect(money(2799.6).replace(/\s/g, " ")).toBe("2 800 ₽");
  });
});

describe("даты", () => {
  test("день — по-русски и в московском поясе", () => {
    expect(day(new Date("2026-08-26T12:00:00+03:00"))).toBe(
      "26 августа 2026 г.",
    );
  });

  test("полночь по МСК не уезжает на сутки назад (как было бы по UTC)", () => {
    expect(day(new Date("2026-08-26T00:30:00+03:00"))).toBe(
      "26 августа 2026 г.",
    );
  });

  test("дата со временем", () => {
    expect(dayTime(new Date("2026-08-26T14:30:00+03:00"))).toContain("14:30");
  });

  test("полночь — «время не указано»: показывается только дата", () => {
    expect(dayMaybeTime(new Date("2026-08-26T00:00:00+03:00"))).toBe(
      "26 августа 2026 г.",
    );
    expect(dayMaybeTime(new Date("2026-08-26T14:30:00+03:00"))).toContain(
      "14:30",
    );
  });
});

describe("каркас страницы", () => {
  test("страница закрыта от индексации — ссылка личная", () => {
    const html = page("<p>тело</p>", "Заказ № 7");
    expect(html).toContain(
      '<meta name="robots" content="noindex, nofollow" />',
    );
    expect(html).toContain("<p>тело</p>");
  });

  test("заголовок экранируется и дополняется брендом", () => {
    expect(page("", '<b>"взлом"</b>')).toContain(
      "<title>&lt;b&gt;&quot;взлом&quot;&lt;/b&gt; · Ти-О-Ту</title>",
    );
  });

  test("подвал берёт контакты из настроек", () => {
    const html = footer(COMPANY);
    expect(html).toContain("Ти-О-Ту · СПб, Лиговский пр., 48");
    expect(html).toContain('href="tel:+79312286878"');
  });

  test("подвал без телефона не рисует пустую ссылку", () => {
    const html = footer(companySettings.parse({ name: "Ти-О-Ту" }));
    expect(html).not.toContain("tel:");
  });

  test("страница ошибки предлагает позвонить", () => {
    expect(errorBody("Ссылка не найдена или устарела.", COMPANY)).toContain(
      "Свяжитесь с нами",
    );
    expect(errorBody("Ссылка не найдена или устарела.")).not.toContain(
      "Свяжитесь с нами",
    );
  });
});
