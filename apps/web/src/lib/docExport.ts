/**
 * Экспорт печатного бланка (квитанция-договор, акт) в Word (.doc).
 *
 * Word открывает HTML с расширением .doc как редактируемый документ, но не
 * понимает ни внешних стилей, ни flex/grid. Раньше вёрстка собиралась по
 * короткому списку Tailwind-классов — все фирменные стили бланка (`.rc-*`
 * живут в styles.css) при этом терялись, и в Word приезжал плоский текст.
 *
 * Теперь стили берём из уже отрисованного на экране бланка через
 * `getComputedStyle` и переносим инлайном: документ выглядит так же, как в
 * PDF. Flex- и grid-раскладки разворачиваются в таблицы — единственную
 * раскладку, которую Word воспроизводит предсказуемо. Картинки встраиваются
 * как data-URI: относительные ссылки внутри .doc-файла не открываются.
 */

/** Свойства, которые переносим инлайном. Больше — Word начинает «плыть». */
const COPY_PROPS = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "color",
  "text-align",
  "text-transform",
  "text-decoration-line",
  "line-height",
  "letter-spacing",
  "background-color",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "vertical-align",
  "list-style-type",
] as const;

/**
 * Сжатие бланка под один лист (доработка 8, п. 2).
 *
 * Квитанция-договор с условиями оказания услуг в Word разъезжалась на две
 * страницы. На экране бланк остаётся прежним — ужимаем только выгрузку:
 * шрифт чуть мельче, вертикальные отступы вдвое, поля листа уже. Бланк с
 * `data-doc-compact` (квитанция) проходит через это, акт — нет.
 */
const COMPACT = {
  font: 0.88,
  /** Межстрочный интервал — тот же множитель, иначе строки «повиснут» */
  line: 0.88,
  /** Вертикальные отступы режем сильнее: они и дают лишнюю страницу */
  gap: 0.5,
  /** Мельче этого текст в Word уже не читается */
  minFontPx: 7,
} as const;

/** Масштабирует значение вида «10.5px»; не px — оставляем как есть. */
function scalePx(value: string, factor: number, min = 0): string {
  const px = Number.parseFloat(value);
  if (!value.endsWith("px") || !Number.isFinite(px)) return value;
  return `${Math.max(min, Math.round(px * factor * 100) / 100)}px`;
}

/** Значение свойства с учётом сжатия бланка. */
function compactValue(prop: string, value: string): string {
  if (prop === "font-size")
    return scalePx(value, COMPACT.font, COMPACT.minFontPx);
  if (prop === "line-height") return scalePx(value, COMPACT.line);
  if (/^(margin|padding)-(top|bottom)$/.test(prop))
    return scalePx(value, COMPACT.gap);
  return value;
}

/** Значения, которые не имеет смысла писать в документ. */
function isNoise(prop: string, value: string): boolean {
  if (!value || value === "none" || value === "normal" || value === "auto")
    return true;
  if (value === "0px" && prop !== "font-size") return true;
  if (prop === "background-color" && value === "rgba(0, 0, 0, 0)") return true;
  if (prop.startsWith("border-") && value.startsWith("0px")) return true;
  return false;
}

/** Шрифты бланка Word подставить не сможет — оставляем понятные запасные. */
function fontStack(value: string): string {
  return /space grotesk/i.test(value)
    ? '"Segoe UI Semibold", "Segoe UI", Arial, sans-serif'
    : '"Segoe UI", Arial, sans-serif';
}

/** Переносит вычисленные стили исходного дерева на клон (деревья совпадают). */
function inlineStyles(
  source: HTMLElement,
  clone: HTMLElement,
  compact: boolean,
) {
  const cs = getComputedStyle(source);
  const parts: string[] = [];
  for (const prop of COPY_PROPS) {
    const raw = cs.getPropertyValue(prop);
    if (isNoise(prop, raw)) continue;
    const value = compact ? compactValue(prop, raw) : raw;
    parts.push(`${prop}:${prop === "font-family" ? fontStack(value) : value}`);
  }
  // Раскладку помним до того, как класс будет снят: по ней собираем таблицы
  clone.dataset.layout = cs.display;
  // Ширину в пикселях запоминаем тоже: Word не знает ни flex, ни grid и без
  // явных процентов раскидывает колонки как ему вздумается — отсюда и «плывёт»
  clone.dataset.w = String(Math.round(source.getBoundingClientRect().width));
  clone.dataset.cols = String(
    cs.gridTemplateColumns.split(" ").filter(Boolean).length || 1,
  );
  clone.dataset.justify = cs.justifyContent;
  clone.setAttribute("style", parts.join(";"));
  clone.removeAttribute("class");

  const srcKids = [...source.children] as HTMLElement[];
  const cloneKids = [...clone.children] as HTMLElement[];
  for (const [i, kid] of srcKids.entries()) {
    const target = cloneKids[i];
    if (target) inlineStyles(kid, target, compact);
  }
}

/**
 * Длинный нумерованный список — в две колонки таблицей (`data-doc-cols="2"`).
 * Условия оказания услуг занимают полстраницы в столбик; в две колонки они
 * помещаются на тот же лист, что и сам заказ. Таблица — единственная
 * раскладка, которую Word воспроизводит предсказуемо.
 */
function splitColumns(root: HTMLElement) {
  for (const list of root.querySelectorAll<HTMLElement>(
    '[data-doc-cols="2"]',
  )) {
    const items = [...list.children] as HTMLElement[];
    list.removeAttribute("data-doc-cols");
    if (items.length < 4) continue;

    const half = Math.ceil(items.length / 2);
    const style = list.getAttribute("style") ?? "";
    const left = list.cloneNode(false) as HTMLElement;
    const right = list.cloneNode(false) as HTMLElement;
    // Нумерация продолжается во второй колонке, а не начинается заново
    right.setAttribute("start", String(half + 1));
    for (const [i, li] of items.entries())
      (i < half ? left : right).appendChild(li);

    const table = document.createElement("table");
    table.setAttribute(
      "style",
      "width:100%;table-layout:fixed;border-collapse:collapse;border:none",
    );
    const tr = document.createElement("tr");
    for (const col of [left, right]) {
      const td = document.createElement("td");
      td.setAttribute(
        "style",
        `border:none;padding:0 8px 0 0;vertical-align:top;width:50%;${style}`,
      );
      td.appendChild(col);
      tr.appendChild(td);
    }
    table.appendChild(tr);
    list.replaceWith(table);
  }
}

/**
 * Одна строка таблицы из набора блоков. Ширину каждой ячейки задаём в
 * процентах по замеренной на экране ширине: без этого Word тянет колонки по
 * содержимому и бланк перекашивает.
 */
function rowOf(
  kids: HTMLElement[],
  spaceBetween: boolean,
): HTMLTableRowElement {
  const widths = kids.map((k) => Number(k.dataset.w) || 0);
  const total = widths.reduce((a, b) => a + b, 0);

  const tr = document.createElement("tr");
  for (const [i, kid] of kids.entries()) {
    const td = document.createElement("td");
    const align =
      spaceBetween && i === kids.length - 1 && kids.length > 1
        ? "right"
        : (kid.style.textAlign ?? "");
    const pct = total > 0 ? Math.round(((widths[i] ?? 0) / total) * 100) : 0;
    td.setAttribute(
      "style",
      `border:none;padding:0;vertical-align:top${
        pct > 0 ? `;width:${pct}%` : ""
      }${align ? `;text-align:${align}` : ""}`,
    );
    td.appendChild(kid);
    tr.appendChild(td);
  }
  return tr;
}

/**
 * Flex и grid → таблица. Идём снизу вверх (сначала вложенные), иначе замена
 * родителя выбрасывает из документа ещё не обработанных детей.
 */
function layoutToTables(root: HTMLElement) {
  const boxes = [...root.querySelectorAll<HTMLElement>("[data-layout]")]
    .filter((el) => /flex|grid/.test(el.dataset.layout ?? ""))
    .reverse();

  for (const el of boxes) {
    const kids = [...el.children] as HTMLElement[];
    if (kids.length === 0) continue;
    const isGrid = (el.dataset.layout ?? "").includes("grid");
    const cols = isGrid
      ? Math.max(1, Number(el.dataset.cols) || 1)
      : kids.length;
    const spaceBetween = (el.dataset.justify ?? "").includes("space-between");

    const table = document.createElement("table");
    table.setAttribute(
      "style",
      `width:100%;table-layout:fixed;border-collapse:collapse;border:none;${el.getAttribute("style") ?? ""}`,
    );
    for (let i = 0; i < kids.length; i += cols) {
      table.appendChild(rowOf(kids.slice(i, i + cols), spaceBetween));
    }
    el.replaceWith(table);
  }

  for (const el of root.querySelectorAll<HTMLElement>("[data-layout]")) {
    el.removeAttribute("data-layout");
    el.removeAttribute("data-cols");
    el.removeAttribute("data-justify");
    // data-w снимаем позже: по нему styleTables считает ширины колонок
  }
}

/**
 * Настоящим таблицам бланка (позиции квитанции, строки акта) — фиксированная
 * раскладка и ширины колонок в процентах, снятые с экрана. Word иначе тянет
 * колонку «Услуга» на весь лист, а «Сумма» уезжает за поля.
 */
function styleTables(root: HTMLElement) {
  for (const table of root.querySelectorAll<HTMLElement>("table")) {
    // Таблицы, собранные из flex/grid, свои ширины уже получили в rowOf
    if ((table.getAttribute("style") ?? "").includes("table-layout")) continue;
    const first = table.querySelector("tr");
    const cells = first
      ? ([...first.children] as HTMLElement[])
      : ([] as HTMLElement[]);
    const widths = cells.map((c) => Number(c.dataset.w) || 0);
    const total = widths.reduce((a, b) => a + b, 0);
    table.setAttribute(
      "style",
      `${table.getAttribute("style") ?? ""};width:100%;table-layout:fixed`,
    );
    if (total > 0) {
      for (const [i, cell] of cells.entries()) {
        const pct = Math.round(((widths[i] ?? 0) / total) * 100);
        cell.setAttribute(
          "style",
          `${cell.getAttribute("style") ?? ""};width:${pct}%`,
        );
      }
    }
  }

  for (const cell of root.querySelectorAll<HTMLElement>("th, td")) {
    // Ячейки, собранные из flex/grid, рамок не получают — у них уже свой стиль
    if ((cell.getAttribute("style") ?? "").includes("border:none")) continue;
    const prev = cell.getAttribute("style") ?? "";
    cell.setAttribute("style", `${prev};padding:4px 6px`);
  }
}

/** Картинки бланка — в data-URI: ссылки на сайт внутри .doc не открываются. */
async function embedImages(source: HTMLElement, clone: HTMLElement) {
  const srcImgs = [...source.querySelectorAll("img")];
  const cloneImgs = [...clone.querySelectorAll("img")];
  await Promise.all(
    srcImgs.map(async (img, i) => {
      const target = cloneImgs[i];
      if (!target) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx || !canvas.width || !canvas.height) throw new Error("no ctx");
        ctx.drawImage(img, 0, 0);
        target.setAttribute("src", canvas.toDataURL("image/png"));
        // Размер на экране, а не исходный: иначе логотип уедет на пол-листа.
        // Высоту задаём обязательно: без неё Word берёт натуральную и
        // растягивает картинку в вертикальную «кляксу» на весь лист.
        const box = img.getBoundingClientRect();
        const w = Math.round(box.width || img.width || canvas.width);
        const ratio = canvas.height / Math.max(1, canvas.width);
        const h = Math.round(box.height || w * ratio);
        target.setAttribute("width", String(w));
        target.setAttribute("height", String(h));
        target.setAttribute("style", `width:${w}px;height:${h}px`);
      } catch {
        // Не вышло встроить — лучше без картинки, чем со сломанной ссылкой
        target.remove();
      }
    }),
  );
}

/** Собирает Word-файл открытого печатного бланка (.doc-print-area). */
export async function buildDocFile(fileName: string): Promise<File | null> {
  const sheet = document.querySelector<HTMLElement>(".doc-print-area");
  if (!sheet) return null;

  // Бланк сам решает, ужимать ли его под один лист (квитанция — да)
  const compact = sheet.dataset.docCompact !== undefined;

  const clone = sheet.cloneNode(true) as HTMLElement;
  // Тулбар и прочее «не для печати» в документ не идут
  for (const el of clone.querySelectorAll(".no-print")) el.remove();
  inlineStyles(sheet, clone, compact);
  // Поля листа задаёт @page — свои отступы бланка иначе удвоятся
  clone.setAttribute(
    "style",
    `${clone.getAttribute("style") ?? ""};padding:0;margin:0`,
  );
  await embedImages(sheet, clone);
  layoutToTables(clone);
  if (compact) splitColumns(clone);
  styleTables(clone);
  // Служебные метки не должны утечь в документ
  for (const el of clone.querySelectorAll<HTMLElement>("[data-w]"))
    el.removeAttribute("data-w");

  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${fileName}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
  @page { size: A4; margin: ${compact ? "10mm" : "12mm"}; }
  body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; color: #2b303a; }
  p { margin: 0 0 ${compact ? "2pt" : "4pt"} 0; }
  /* Word без этого верстает таблицы по содержимому — бланк расползается */
  table { border-collapse: collapse; width: 100%; table-layout: fixed; }
  td, th { word-wrap: break-word; overflow-wrap: break-word; }
  img { max-width: 100%; }
  ol, ul { margin: 0 0 ${compact ? "2pt" : "4pt"} 0; padding-left: 14px; }
  li { margin-bottom: ${compact ? "1pt" : "2pt"}; }
</style>
</head>
<body>${clone.innerHTML}</body></html>`;

  // BOM в начале — иначе Word откроет кириллицу в неверной кодировке
  return new File(["﻿", html], `${fileName}.doc`, {
    type: "application/msword;charset=utf-8",
  });
}

/** Скачивает печатный бланк как Word-файл. */
export async function downloadDocSheet(fileName: string) {
  const file = await buildDocFile(fileName);
  if (!file) return;
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  URL.revokeObjectURL(url);
}
