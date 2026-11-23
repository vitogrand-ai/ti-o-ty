import { taskInput, taskUpdate } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { requireAuth, requireStaff } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const tasks = new Hono();

tasks.use("*", requireAuth, requireStaff);

const taskInclude = {
  deal: {
    select: {
      id: true,
      number: true,
      title: true,
      client: { select: { name: true } },
    },
  },
  client: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
} as const;

tasks.get("/", async (c) => {
  const done = c.req.query("done");
  const clientId = c.req.query("clientId");
  const dealId = c.req.query("dealId");
  const assigneeId = c.req.query("assigneeId");
  const conversationId = c.req.query("conversationId");
  const data = await prisma.task.findMany({
    where: {
      done: done === undefined ? undefined : done === "true",
      clientId: clientId || undefined,
      dealId: dealId || undefined,
      assigneeId: assigneeId || undefined,
      conversationId: conversationId || undefined,
    },
    orderBy: [{ done: "asc" }, { dueDate: "asc" }, { createdAt: "desc" }],
    include: taskInclude,
    take: 200,
  });
  return c.json(serialize(data));
});

tasks.post("/", zValidator("json", taskInput), async (c) => {
  const i = c.req.valid("json");
  const created = await prisma.task.create({
    data: {
      title: i.title,
      dueDate: i.dueDate ?? null,
      dealId: i.dealId || null,
      clientId: i.clientId || null,
      assigneeId: i.assigneeId || null,
    },
    include: taskInclude,
  });
  return c.json(serialize(created), 201);
});

tasks.patch("/:id", zValidator("json", taskUpdate), async (c) => {
  const i = c.req.valid("json");
  const updated = await prisma.task.update({
    where: { id: c.req.param("id") },
    data: {
      ...(i.title !== undefined ? { title: i.title } : {}),
      ...(i.dueDate !== undefined ? { dueDate: i.dueDate } : {}),
      ...(i.done !== undefined ? { done: i.done } : {}),
      ...(i.assigneeId !== undefined
        ? { assigneeId: i.assigneeId || null }
        : {}),
    },
    include: taskInclude,
  });
  return c.json(serialize(updated));
});

tasks.delete("/:id", async (c) => {
  await prisma.task.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
