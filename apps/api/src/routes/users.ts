import { userCreateInput, userUpdateInput } from "@crmbase/shared";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { type AuthUser, requireAuth, requireRole, requireStaff } from "../auth";
import { prisma } from "../db";
import { serialize } from "../lib/serialize";
import { invalidateUser } from "../lib/userState";

export const users = new Hono();

// Управление пользователями — только для администраторов
users.use("*", requireAuth);
users.get("/directory", requireStaff, async (c) =>
  c.json(
    await prisma.user.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        active: true,
        role: true,
        position: true,
      },
      orderBy: { name: "asc" },
    }),
  ),
);
users.use("*", requireRole("ADMIN"));

const safeSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  position: true,
  active: true,
  createdAt: true,
} as const;

// Иерархия ролей для сортировки списка
const ROLE_ORDER: Record<string, number> = {
  ADMIN: 0,
  DIRECTOR: 1,
  MANAGER: 2,
  EMPLOYEE: 3,
  MASTER_CLEAN: 4,
  MASTER_PAINT: 5,
  MASTER_REPAIR: 6,
  TECHNOLOGIST: 7,
};

users.get("/", async (c) => {
  const data = await prisma.user.findMany({ select: safeSelect });
  // Сортируем по иерархии ролей, внутри роли — по дате создания.
  data.sort(
    (a, b) =>
      (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return c.json(serialize(data));
});

users.post("/", zValidator("json", userCreateInput), async (c) => {
  const input = c.req.valid("json");
  const created = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      role: input.role,
      position: input.position || null,
      passwordHash: await Bun.password.hash(input.password),
    },
    select: safeSelect,
  });
  return c.json(serialize(created), 201);
});

users.put("/:id", zValidator("json", userUpdateInput), async (c) => {
  const id = c.req.param("id");
  const input = c.req.valid("json");
  const me = c.get("user") as AuthUser;

  // Нельзя заблокировать или разжаловать самого себя
  if (id === me.sub && (!input.active || input.role !== "ADMIN")) {
    return c.json(
      { error: "Нельзя заблокировать или понизить собственную учётную запись" },
      400,
    );
  }

  const updated = await prisma.user.update({
    where: { id },
    data: {
      name: input.name,
      role: input.role,
      position: input.position || null,
      active: input.active,
      ...(input.password
        ? { passwordHash: await Bun.password.hash(input.password) }
        : {}),
    },
    select: safeSelect,
  });
  // Сбрасываем кеш доступа — блокировка/смена роли действуют сразу.
  invalidateUser(id);
  return c.json(serialize(updated));
});

users.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const me = c.get("user") as AuthUser;
  if (id === me.sub) {
    return c.json({ error: "Нельзя удалить собственную учётную запись" }, 400);
  }
  await prisma.user.delete({ where: { id } });
  invalidateUser(id);
  return c.body(null, 204);
});
