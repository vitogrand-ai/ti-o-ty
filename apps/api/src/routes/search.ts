import { Prisma } from "@prisma/client";
import { Hono } from "hono";
import { requireAuth, requireStaff } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const search = new Hono();

search.use("*", requireAuth, requireStaff);

// Глобальный поиск по сделкам, клиентам и каталогу
search.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2) return c.json({ deals: [], clients: [], products: [] });

  const ci = Prisma.QueryMode.insensitive;
  const num = parseInt(q.replace(/\D/g, ""), 10);

  const dealOr: Prisma.DealWhereInput[] = [
    { title: { contains: q, mode: ci } },
    { client: { name: { contains: q, mode: ci } } },
  ];
  if (Number.isFinite(num)) dealOr.unshift({ number: num });

  const [deals, clients, products] = await Promise.all([
    prisma.deal.findMany({
      where: { OR: dealOr },
      include: {
        client: { select: { name: true } },
        stage: { select: { name: true, kind: true, color: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.client.findMany({
      where: {
        OR: [
          { name: { contains: q, mode: ci } },
          { phone: { contains: q } },
          { company: { contains: q, mode: ci } },
        ],
      },
      take: 6,
    }),
    prisma.product.findMany({
      where: {
        active: true,
        OR: [
          { name: { contains: q, mode: ci } },
          { sku: { contains: q, mode: ci } },
        ],
      },
      include: { category: { select: { name: true } } },
      take: 6,
    }),
  ]);

  return c.json(
    serialize({
      deals: deals.map((d) => ({
        id: d.id,
        number: d.number,
        title: d.title,
        clientName: d.client.name,
        amount: d.amount,
        stage: d.stage,
      })),
      clients: clients.map((cl) => ({
        id: cl.id,
        name: cl.name,
        phone: cl.phone,
        company: cl.company,
      })),
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        category: p.category?.name ?? null,
        price: p.price,
      })),
    }),
  );
});
