import { interactionInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { type AuthUser, requireAuth, requireStaff } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const interactions = new Hono();

interactions.use("*", requireAuth, requireStaff);

interactions.get("/", async (c) => {
  const clientId = c.req.query("clientId");
  const dealId = c.req.query("dealId");
  if (!clientId && !dealId) {
    return c.json({ error: "Укажите clientId или dealId" }, 400);
  }
  const data = await prisma.interaction.findMany({
    where: {
      clientId: clientId || undefined,
      dealId: dealId || undefined,
    },
    orderBy: { createdAt: "desc" },
  });
  return c.json(serialize(data));
});

interactions.post("/", zValidator("json", interactionInput), async (c) => {
  const i = c.req.valid("json");
  const user = c.get("user") as AuthUser | undefined;
  const created = await prisma.interaction.create({
    data: {
      clientId: i.clientId,
      dealId: i.dealId || null,
      type: i.type,
      text: i.text,
      author: user?.name ?? null,
    },
  });
  return c.json(serialize(created), 201);
});

interactions.delete("/:id", async (c) => {
  await prisma.interaction.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
