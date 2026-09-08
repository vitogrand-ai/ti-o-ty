/**
 * Вёрстка страниц «наружу» — тех, что клиент открывает по ссылке без входа
 * в CRM (сейчас это страница заказа, см. routes/publicOrder.ts).
 *
 * Страницу отдаёт сам API серверным HTML, а не SPA. Так сделано намеренно:
 * наружу уходит ровно то, что положил в разметку сервер, — общий API и его
 * типы за границу CRM не выносятся, и «лишнее поле» не может утечь вместе с
 * ответом. Здесь живут каркас, стили и форматтеры, чтобы публичные страницы
 * выглядели одинаково и не расходились при правках.
 *
 * Оформление — по брендбуку (brand_assets/BRAND.md): фирменный синий #000CBF,
 * Space Grotesk в заголовках, Inter в тексте.
 */
import { type CompanySettings, telHref } from "@crmbase/shared";

/** Экранирование для вставки внешних данных в HTML. */
export function esc(v: unknown): string {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Значение для вставки внутрь <script>: HTML-экранирование здесь сломало бы
 * строковый литерал, а «</script>» в значении разорвал бы тег.
 */
export function jsLit(v: unknown): string {
  return JSON.stringify(String(v ?? "")).replaceAll("<", "\\u003c");
}

/** Сумма рублями, без копеек: «3 500 ₽». */
export function money(v: number): string {
  return `${new Intl.NumberFormat("ru-RU").format(Math.round(v))} ₽`;
}

const TZ = "Europe/Moscow";

const dayFmt = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: TZ,
});

const dayTimeFmt = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: TZ,
});

/** «26 августа 2026 г.» */
export const day = (d: Date): string => dayFmt.format(d);
/** «26 августа, 14:30» */
export const dayTime = (d: Date): string => dayTimeFmt.format(d);
/** То же, но полночь — только дата: время доставки не указывали */
export const dayMaybeTime = (d: Date): string => {
  const s = dayTimeFmt.format(d);
  return s.endsWith("00:00") ? dayFmt.format(d) : s;
};

/** Телефон ссылкой, если он задан в карточке компании. */
function phoneLink(co: CompanySettings): string {
  return co.phone
    ? `<a href="tel:${esc(telHref(co.phone))}">${esc(co.phone)}</a>`
    : "";
}

/**
 * Подвал с контактами. Данные — из карточки компании (настройки), чтобы адрес
 * и телефон не приходилось править в коде каждой страницы.
 */
export function footer(co: CompanySettings): string {
  const about = [co.name, co.address].filter(Boolean).join(" · ");
  const tel = phoneLink(co);
  return `<div class="foot">${esc(about)}${tel ? ` · ${tel}` : ""}</div>`;
}

/** Страница-ошибка: ссылка устарела или отозвана. */
export function errorBody(text: string, co?: CompanySettings): string {
  const tel = co ? phoneLink(co) : "";
  return `<div class="err"><p>${esc(text)}</p>
    ${tel ? `<p>Свяжитесь с нами: ${tel}</p>` : ""}</div>`;
}

/**
 * Каркас страницы. `noindex` стоит везде: ссылка предназначена конкретному
 * человеку, и в поисковой выдаче ей делать нечего.
 */
export function page(body: string, title = "Ти-О-Ту"): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="theme-color" content="#000cbf" />
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
<title>${esc(title)} · Ти-О-Ту</title>
<style>${STYLES}</style>
</head>
<body><div class="wrap"><div class="sheet">${body}</div></div></body>
</html>`;
}

/**
 * Стили публичных страниц. Держим их одной строкой в коде, а не отдельным
 * файлом: страница должна открываться одним запросом и не зависеть от раздачи
 * статики (её отдаёт nginx из сборки CRM, а API живёт за прокси).
 */
const STYLES = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f8f9fc; color: #0d1029;
    font: 15px/1.7 "Inter", system-ui, -apple-system, "Segoe UI", sans-serif; }
  .wrap { max-width: 640px; margin: 0 auto; padding: 0 0 40px; }
  .sheet { background: #fff;
    box-shadow: 0 2px 4px rgba(7,11,74,.07), 0 12px 32px rgba(7,11,74,.12); }

  /* Шапка: многослойный градиент по бренду, а не плоская заливка */
  .cover { position: relative; overflow: hidden; background: #000cbf; color: #fff;
    padding: 26px 24px 22px; }
  .cover::before, .cover::after { content: ""; position: absolute; pointer-events: none; }
  .cover::before { width: 340px; height: 340px; top: -170px; right: -90px;
    background: radial-gradient(circle, rgba(61,71,240,.85), rgba(61,71,240,0) 70%); }
  .cover::after { width: 300px; height: 300px; bottom: -170px; left: -70px;
    background: radial-gradient(circle, rgba(253,186,47,.35), rgba(253,186,47,0) 70%); }
  .cover > * { position: relative; }
  .brand { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
  .brand img { height: 34px; width: auto; }
  .brand .no { text-align: right; font-size: 11px; letter-spacing: .09em;
    text-transform: uppercase; color: rgba(255,255,255,.6); }
  h1 { font-family: "Space Grotesk", system-ui, sans-serif; font-size: 23px; line-height: 1.25;
    letter-spacing: -.03em; margin: 16px 0 0; font-weight: 700; }
  .when { margin: 6px 0 0; font-size: 14px; color: rgba(255,255,255,.72); }

  .body { padding: 20px 24px 24px; }
  .cap { font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: #6a6f8c;
    font-weight: 600; margin: 0 0 8px; }
  .cap.sp { margin-top: 26px; }
  .lead { margin: 0 0 4px; font-size: 15.5px; }
  .muted { color: #8b90a8; }

  .row { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0;
    border-bottom: 1px solid #e5e8f0; font-size: 14.5px; }
  .row span { color: #6a6f8c; white-space: nowrap; }
  .row .sub { display: block; font-size: 12.5px; color: #8b90a8; white-space: normal; }

  .total { display: flex; align-items: center; justify-content: space-between; gap: 16px;
    margin-top: 18px; padding: 16px 18px; border-radius: 14px; background: #eef1ff; }
  .total .num { font-family: "Space Grotesk", system-ui, sans-serif; font-size: 30px;
    font-weight: 700; letter-spacing: -.03em; color: #000cbf; }
  .total .lbl { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: #6a6f8c;
    font-weight: 600; }

  /* Пилюля статуса */
  .pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 11px;
    border-radius: 999px; font-size: 13px; font-weight: 600;
    background: rgba(255,255,255,.14); color: #fff; }
  .pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #fdba2f; }
  .pill.live .dot { background: #7ee2a8; }
  .pill.off .dot { background: rgba(255,255,255,.5); }

  /* Шаги заказа */
  .steps { margin: 0; padding: 0; list-style: none; }
  .steps li { position: relative; padding: 0 0 16px 26px; }
  .steps li::before { content: ""; position: absolute; left: 4px; top: 6px; width: 10px; height: 10px;
    border-radius: 50%; background: #3d47f0; }
  .steps li::after { content: ""; position: absolute; left: 8.5px; top: 20px; bottom: 0; width: 1px;
    background: #e5e8f0; }
  .steps li:last-child { padding-bottom: 0; }
  .steps li:last-child::after { display: none; }
  .steps li.past::before { background: #c3c7d8; }
  .steps li.now::before { box-shadow: 0 0 0 4px rgba(61,71,240,.18); }
  .steps b { display: block; font-size: 14.5px; font-weight: 600; }
  .steps span { font-size: 13.5px; color: #6a6f8c; }

  /* Форма вопроса */
  .cta { margin-top: 22px; padding: 20px; border-radius: 16px; background: #0d1029; color: #fff; }
  .cta b { font-family: "Space Grotesk", system-ui, sans-serif; font-size: 17px; }
  .cta p { margin: 8px 0 0; font-size: 13.5px; color: rgba(255,255,255,.6); line-height: 1.6; }
  .cta textarea, .cta input { width: 100%; margin-top: 12px; padding: 12px 14px; border-radius: 10px;
    border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.06); color: #fff;
    font: inherit; font-size: 15px; }
  .cta textarea { min-height: 86px; resize: vertical; }
  .cta textarea::placeholder, .cta input::placeholder { color: rgba(255,255,255,.42); }
  .cta textarea:focus-visible, .cta input:focus-visible { outline: 2px solid #fdba2f; outline-offset: 1px; }
  button { width: 100%; margin-top: 12px; padding: 14px 20px; border: 0; border-radius: 999px;
    background: #3d47f0; color: #fff; font: inherit; font-size: 15.5px; font-weight: 600;
    cursor: pointer; box-shadow: 0 6px 20px rgba(0,12,191,.32);
    transition: transform .16s ease-out, opacity .16s ease-out; }
  button:hover { transform: translateY(-1px); }
  button:active { transform: translateY(1px); }
  button:focus-visible { outline: 2px solid #fdba2f; outline-offset: 2px; }
  button:disabled { opacity: .6; cursor: default; transform: none; }

  .done { margin-top: 22px; padding: 20px; border-radius: 16px; background: #eafaf0;
    border: 1px solid #b7e9c8; }
  .done b { display: block; font-size: 16.5px; color: #14663a; }
  .done p { margin: 6px 0 0; font-size: 14px; color: #2f6b4c; }
  .err { padding: 48px 24px; text-align: center; color: #6a6f8c; }
  .err a { color: #000cbf; }
  .note { margin-top: 14px; padding: 13px 15px; border-radius: 12px; background: #f8f9fc;
    border: 1px solid #e5e8f0; font-size: 13.5px; color: #4a4f6b; }
  .foot { padding: 16px 24px 22px; font-size: 12.5px; color: #6a6f8c; }
  .foot a { color: #000cbf; }

  @media (max-width: 560px) {
    .body { padding: 18px 16px 22px; }
    .cover { padding: 22px 16px 20px; }
    .foot { padding: 14px 16px 20px; }
    .total .num { font-size: 26px; }
  }
  @media (prefers-reduced-motion: reduce) {
    button { transition: none; }
    button:hover, button:active { transform: none; }
  }
`;
