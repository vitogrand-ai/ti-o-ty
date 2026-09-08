/**
 * Импорт прайса «Ти-О-Ту» в каталог CRM из xlsx (data/Доработка 2).
 *
 * Лист устроен так: строка-заголовок раздела («Химчистка ОБУВИ»), под ней —
 * позиции вида [№, название, цена, примечание]. У сумок две колонки цен —
 * чистка и покраска, поэтому одна строка даёт две услуги.
 *
 * Цена бывает текстом «от 3000» — в каталоге храним число, а пометку «от»
 * переносим в описание, чтобы менеджер видел, что сумма минимальная.
 *
 * Демо-позиции не удаляем (на них ссылаются существующие сделки) — просто
 * снимаем флаг active, чтобы они пропали из каталога и подсказок.
 *
 * Запуск: bun run scripts/import-price.ts <путь к xlsx>  (или env PRICE_XLSX)
 */
import { readFileSync } from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import * as XLSX from "@e965/xlsx";

const prisma = new PrismaClient();

const FILE = process.argv[2] ?? process.env.PRICE_XLSX;
if (!FILE) {
  console.error(
    "Укажите путь к файлу: bun run scripts/import-price.ts <путь к Прайс....xlsx>\n" +
      "или задайте переменную окружения PRICE_XLSX.",
  );
  process.exit(1);
}

/** Разделы прайса → категории каталога. */
const SECTIONS: Record<string, { name: string; slug: string }> = {
  "хитмчистка обуви": { name: "Химчистка обуви", slug: "himchistka-obuvi" },
  "химчистка обуви": { name: "Химчистка обуви", slug: "himchistka-obuvi" },
  "ремонт обуви": { name: "Ремонт обуви", slug: "remont-obuvi" },
  "покраска обуви": { name: "Покраска обуви", slug: "pokraska-obuvi" },
  сумки: { name: "Сумки: чистка и покраска", slug: "sumki" },
  "ремонт сумок": { name: "Ремонт сумок", slug: "remont-sumok" },
};

/**
 * Цена из ячейки. Числа берём как есть, строки вида «от 3000» разбираем и
 * сообщаем, что сумма минимальная.
 */
function parsePrice(v: unknown): { price: number; from: boolean } | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0)
    return { price: Math.round(v), from: false };
  if (typeof v === "string") {
    const from = /от/i.test(v);
    const digits = v.replace(/[^\d]/g, "");
    if (!digits) return null;
    return { price: Number(digits), from };
  }
  return null;
}

/** Описание позиции: примечание из прайса + пометка о минимальной цене. */
function buildNote(from: boolean, comment: unknown): string | null {
  const parts = [
    from ? "цена от указанной" : "",
    String(comment ?? "").trim(),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ").slice(0, 500) : null;
}

async function main() {
  console.log("📖 Чтение прайса…");
  // ESM-сборка xlsx под Bun не видит fs — читаем файл сами и парсим буфер
  const wb = XLSX.read(readFileSync(FILE));
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    blankrows: false,
    defval: "",
  });

  const categoryBySlug = new Map<string, string>();
  async function getCategory(name: string, slug: string): Promise<string> {
    const cached = categoryBySlug.get(slug);
    if (cached) return cached;
    const cat = await prisma.category.upsert({
      where: { slug },
      create: { name, slug, description: "Прайс Ти-О-Ту" },
      update: { name },
    });
    categoryBySlug.set(slug, cat.id);
    return cat.id;
  }

  let categoryId: string | null = null;
  let sectionName = "";
  // Сумки: в шапке раздела две колонки цен, поэтому строка даёт две услуги
  let bagsMode = false;
  const seen = new Set<string>();
  let created = 0;
  let updated = 0;

  for (const r of rows) {
    const first = String(r[0] ?? "").trim();
    const second = String(r[1] ?? "").trim();

    // Строка-заголовок раздела: номера нет, во второй колонке — название
    if (!first && second) {
      const key = second.toLowerCase().replace(/\s+/g, " ");
      const section = SECTIONS[key];
      if (section) {
        categoryId = await getCategory(section.name, section.slug);
        sectionName = section.name;
        bagsMode = section.slug === "sumki";
        console.log(`\n📂 ${section.name}`);
      }
      continue;
    }

    // Позиция прайса: номер в первой колонке, название во второй
    if (!second || !categoryId) continue;

    // Для сумок раскрываем строку в две услуги — чистку и покраску
    const variants = bagsMode
      ? [
          { suffix: "чистка", cell: r[2] },
          { suffix: "покраска", cell: r[3] },
        ]
      : [{ suffix: "", cell: r[2] }];

    for (const v of variants) {
      const parsed = parsePrice(v.cell);
      if (!parsed) continue;

      const name = (
        bagsMode ? `Сумка ${second} — ${v.suffix}` : second
      ).replace(/\s+/g, " ");
      // Одно и то же название внутри разных разделов допустимо, внутри — нет
      const key = `${categoryId}|${name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const existing = await prisma.product.findFirst({
        where: { name, categoryId },
        select: { id: true },
      });
      const data = {
        name: name.slice(0, 200),
        type: "SERVICE" as const,
        price: new Prisma.Decimal(parsed.price),
        unit: "услуга",
        description: buildNote(parsed.from, bagsMode ? "" : r[3]),
        categoryId,
        active: true,
      };

      if (existing) {
        await prisma.product.update({ where: { id: existing.id }, data });
        updated++;
      } else {
        await prisma.product.create({ data });
        created++;
      }
      console.log(`   ${parsed.from ? "от " : ""}${parsed.price} ₽ · ${name}`);
    }
  }

  // Демо-позиции прячем: они всё ещё нужны старым сделкам, но в каталоге
  // им не место рядом с настоящим прайсом.
  const priceCategoryIds = [...categoryBySlug.values()];
  const hidden = await prisma.product.updateMany({
    where: { categoryId: { notIn: priceCategoryIds } },
    data: { active: false },
  });

  console.log(
    `\n✅ Прайс загружен: добавлено ${created}, обновлено ${updated}, скрыто демо-позиций ${hidden.count}.`,
  );
  console.log(
    `   Категорий: ${categoryBySlug.size} (${sectionName ? "последняя: " + sectionName : ""})`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
