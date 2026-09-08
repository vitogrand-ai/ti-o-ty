import { Hono } from "hono";
import { requireAuth, requireRole } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";

export const audit = new Hono();

// Журнал доступен администраторам и руководителю
audit.use("*", requireAuth, requireRole("ADMIN", "DIRECTOR"));

audit.get("/", async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? 200), 500);
  const data = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return c.json(serialize(data));
});
