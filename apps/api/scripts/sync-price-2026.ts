/** Обновление каталога по новому формату прайса. По умолчанию — только проверка. */
import { readFileSync, writeFileSync } from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import * as XLSX from "@e965/xlsx";

const sections = [
  ["хитмчистка обуви", "Химчистка обуви", "himchistka-obuvi"],
  ["покраска обуви", "Покраска обуви", "pokraska-obuvi"],
  ["реставрация обуви", "Реставрация обуви", "restavraciya-obuvi"],
  ["ремонт обуви", "Ремонт обуви", "remont-obuvi"],
  ["химчистка сумок", "Химчистка сумок", "himchistka-sumok"],
  ["покраска сумок", "Покраска сумок", "pokraska-sumok"],
  ["ремонт сумок", "Ремонт сумок", "remont-sumok"],
  ["куртки", "Куртки", "kurtki"],
  ["дополнительно", "Дополнительно", "dopolnitelno"],
] as const;
const normalize = (v: unknown) =>
  String(v ?? "")
    .trim()
    .replace(/\s+/g, " ");
const file = process.argv[2];
if (!file) throw new Error("Укажите путь к прайсу xlsx");
const wb = XLSX.read(readFileSync(file));
if (wb.SheetNames.length !== 1) throw new Error("Ожидался один лист прайса");
const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], {
  header: 1,
  defval: "",
  blankrows: false,
});
type Entry = {
  name: string;
  price: number;
  description: string | null;
  unit: string;
  slug: string;
  alias?: string;
};
const entries: Entry[] = [];
let section: (typeof sections)[number] | undefined;
const found = new Set<string>();
for (const row of rows) {
  const label = normalize(row[1]);
  if (!label) continue;
  const header = sections.find((s) => s[0] === label.toLowerCase());
  if (header) {
    section = header;
    found.add(header[2]);
    continue;
  }
  if (!section) throw new Error(`Услуга вне раздела: ${label}`);
  const raw = normalize(row[2]);
  if (!/^(от\s*)?\d+(?:[ \u00a0]\d{3})*$/i.test(raw)) {
    throw new Error(`Неизвестный раздел или неверная цена: ${label}: ${raw}`);
  }
  const price = Number(raw.replace(/\D/g, ""));
  if (!Number.isSafeInteger(price) || price <= 0)
    throw new Error(`Неверная цена: ${label}`);
  const comment = normalize(row[3]);
  const from =
    /^от\b/i.test(raw) || comment.toLowerCase() === "от" || /^от\s/i.test(raw);
  const description =
    [
      from ? "цена от указанной" : "",
      comment.toLowerCase() === "от" ? "" : comment,
    ]
      .filter(Boolean)
      .join(" · ") || null;
  const slug = section[2];
  const bagSuffix =
    slug === "himchistka-sumok"
      ? "чистка"
      : slug === "pokraska-sumok"
        ? "покраска"
        : null;
  const alias = bagSuffix ? `Сумка ${label} — ${bagSuffix}` : undefined;
  const name = alias ?? label;
  if (entries.some((e) => e.slug === slug && e.name === name))
    throw new Error(`Дубль: ${name}`);
  entries.push({
    name,
    price,
    description,
    unit: comment === "за см" ? "см" : "услуга",
    slug,
    alias,
  });
}
if (found.size !== sections.length || entries.length !== 71)
  throw new Error(
    `Неполный прайс: ${found.size} разделов, ${entries.length} услуг`,
  );

const prisma = new PrismaClient();
try {
  const categories = await prisma.category.findMany();
  const products = await prisma.product.findMany({
    include: { category: true },
  });
  const managedSlugs: string[] = [...sections.map((s) => s[2]), "sumki"];
  const used = new Set<string>();
  const plan = entries.map((entry) => {
    const candidates = products.filter(
      (p) =>
        p.name === entry.name &&
        (p.category?.slug === entry.slug ||
          (entry.alias && p.category?.slug === "sumki")),
    );
    if (candidates.length > 1)
      throw new Error(`Несколько совпадений: ${entry.name}`);
    const existing = candidates[0];
    if (existing) used.add(existing.id);
    return { entry, existing };
  });
  const obsolete = products.filter(
    (p) =>
      p.active &&
      managedSlugs.includes(p.category?.slug ?? "") &&
      !used.has(p.id),
  );
  console.log(
    JSON.stringify(
      {
        mode: process.argv.includes("--apply") ? "apply" : "dry-run",
        total: entries.length,
        matched: used.size,
        create: plan.length - used.size,
        categories: sections.map((s) => ({
          name: s[1],
          count: entries.filter((e) => e.slug === s[2]).length,
        })),
        hide: obsolete.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category?.name,
        })),
        changes: plan.map(({ entry, existing }) => ({
          name: entry.name,
          category: entry.slug,
          before: existing ? Number(existing.price) : null,
          after: entry.price,
          description: entry.description,
        })),
      },
      null,
      2,
    ),
  );
  if (process.argv.includes("--apply")) {
    const backup = `catalog-before-price-${Date.now()}.json`;
    writeFileSync(backup, JSON.stringify({ categories, products }, null, 2), {
      mode: 0o600,
      flag: "wx",
    });
    console.log(`BACKUP ${backup}`);
    await prisma.$transaction(
      async (tx) => {
        const ids = new Map<string, string>();
        for (const [, name, slug] of sections) {
          const cat = await tx.category.upsert({
            where: { slug },
            create: { name, slug, description: "Прайс Ти-О-Ту" },
            update: { name },
          });
          ids.set(slug, cat.id);
        }
        for (const { entry, existing } of plan) {
          const data = {
            name: entry.name,
            price: new Prisma.Decimal(entry.price),
            description: entry.description,
            unit: entry.unit,
            type: "SERVICE" as const,
            active: true,
            categoryId: ids.get(entry.slug)!,
          };
          if (existing)
            await tx.product.update({ where: { id: existing.id }, data });
          else await tx.product.create({ data });
        }
        await tx.product.updateMany({
          where: { id: { in: obsolete.map((p) => p.id) } },
          data: { active: false },
        });
        const actual = await tx.product.findMany({
          where: { active: true, category: { slug: { in: managedSlugs } } },
          include: { category: true },
        });
        if (
          actual.length !== entries.length ||
          entries.some(
            (e) =>
              !actual.some(
                (p) =>
                  p.name === e.name &&
                  p.category?.slug === e.slug &&
                  Number(p.price) === e.price &&
                  p.description === e.description &&
                  p.unit === e.unit,
              ),
          )
        ) {
          throw new Error(
            "Каталог не совпадает с прайсом. Изменения отменены.",
          );
        }
      },
      { timeout: 60000 },
    );
    console.log(
      "VERIFIED: 71 услуг, цены, категории, описания и единицы совпадают с прайсом.",
    );
  }
} finally {
  await prisma.$disconnect();
}
