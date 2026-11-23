import { randomUUID } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { requireAuth, requireManager } from "../auth";
import { prisma } from "../db";
import { fileResponse } from "../lib/fileServe";
import { serialize } from "../lib/serialize";
import { esc } from "../lib/publicPage";

export const revision8 = new Hono();
const albumDir = join(process.cwd(), "uploads", "albums");
const resourceDir = join(process.cwd(), "resources");
const isManager = (role: string) =>
  ["ADMIN", "DIRECTOR", "MANAGER"].includes(role);

// Публичный альбом содержит только выбранные фотографии. Клиентские данные не выдаём.
revision8.get("/share/:token", async (c) => {
  const album = await prisma.photoAlbum.findUnique({
    where: { publicToken: c.req.param("token") },
    include: { photos: { orderBy: { createdAt: "asc" } } },
  });
  if (!album) return c.text("Альбом не найден или ссылка отозвана", 404);
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  return c.html(
    `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(album.title)}</title><style>body{font:16px system-ui;background:#f6f7fb;color:#11152c;margin:24px auto;padding:0 16px;max-width:1100px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}img{width:100%;max-height:70vh;object-fit:contain}figure{margin:0;background:white;padding:12px}figcaption{margin-top:8px}</style><h1>${esc(album.title)}</h1><main>${album.photos.map((p) => `<figure><img loading="lazy" src="/api/revision8/share/${encodeURIComponent(c.req.param("token"))}/photos/${p.id}" alt="${esc(p.name)}"><figcaption>${esc([p.pairKey, p.kind === "BEFORE" ? "До" : p.kind === "AFTER" ? "После" : "", ...p.tags.map((t) => `#${t}`)].filter(Boolean).join(" · "))}</figcaption></figure>`).join("")}</main></html>`,
  );
});
revision8.get("/share/:token/photos/:id", async (c) => {
  const photo = await prisma.albumPhoto.findFirst({
    where: {
      id: c.req.param("id"),
      album: { publicToken: c.req.param("token") },
    },
  });
  if (!photo) return c.text("Файл не найден", 404);
  const file = Bun.file(join(albumDir, photo.path));
  if (!(await file.exists())) return c.text("Файл не найден", 404);
  const response = fileResponse(file, photo);
  response.headers.set("Cache-Control", "no-store");
  return response;
});

revision8.use("*", requireAuth);

revision8.get("/feedback", async (c) => {
  const user = c.get("user");
  const userId = isManager(user.role) ? c.req.query("userId") : user.sub;
  const rows = await prisma.staffFeedback.findMany({
    where: userId ? { userId } : {},
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  const people = await prisma.user.findMany({
    where: { id: { in: rows.map((x) => x.userId) } },
    select: { id: true, name: true },
  });
  return c.json(
    serialize(
      rows.map((x) => ({
        ...x,
        user: {
          name: people.find((u) => u.id === x.userId)?.name ?? "Сотрудник",
        },
      })),
    ),
  );
});
revision8.post(
  "/feedback",
  zValidator(
    "json",
    z.object({
      userId: z.string().optional(),
      text: z.string().trim().min(3).max(3000),
      kind: z.enum(["QUESTION", "SUGGESTION"]),
    }),
  ),
  async (c) => {
    const user = c.get("user"),
      input = c.req.valid("json");
    const userId =
      isManager(user.role) && input.userId ? input.userId : user.sub;
    if (
      !(await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }))
    )
      return c.json({ error: "Сотрудник не найден" }, 404);
    return c.json(
      serialize(
        await prisma.staffFeedback.create({
          data: {
            userId,
            text: input.text,
            kind: input.kind,
            authorId: user.sub,
            authorName: user.name,
          },
        }),
      ),
      201,
    );
  },
);
revision8.patch(
  "/feedback/:id",
  requireManager,
  zValidator("json", z.object({ implemented: z.boolean() })),
  async (c) =>
    c.json(
      serialize(
        await prisma.staffFeedback.update({
          where: { id: c.req.param("id") },
          data: c.req.valid("json"),
        }),
      ),
    ),
);

revision8.get("/resources", async (c) => {
  const files = await readdir(resourceDir).catch(() => []);
  return c.json(
    files.filter((n) => !n.startsWith(".")).map((name) => ({ name })),
  );
});
revision8.post("/resources", requireManager, async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File) || file.size > 25 * 1024 * 1024)
    return c.json({ error: "Нужен файл до 25 МБ" }, 400);
  const name = basename(file.name)
    .replace(/[^\p{L}\p{N} .()_-]/gu, "_")
    .slice(0, 180);
  if (!name || name.startsWith("."))
    return c.json({ error: "Проверьте имя файла" }, 400);
  await mkdir(resourceDir, { recursive: true });
  if (await Bun.file(join(resourceDir, name)).exists())
    return c.json({ error: "Материал с таким именем уже есть" }, 409);
  await Bun.write(join(resourceDir, name), file);
  return c.json({ name }, 201);
});
revision8.get("/resources/:name", async (c) => {
  const name = c.req.param("name");
  if (name !== basename(name) || name.includes("\\")) return c.notFound();
  const file = Bun.file(join(resourceDir, name));
  if (!(await file.exists())) return c.notFound();
  return fileResponse(file, { name, mime: file.type, forceDownload: true });
});

revision8.use("/albums", requireManager);
revision8.use("/albums/*", requireManager);
revision8.get("/albums", async (c) =>
  c.json(
    serialize(
      await prisma.photoAlbum.findMany({
        include: { photos: { orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ),
  ),
);
revision8.post(
  "/albums",
  zValidator("json", z.object({ title: z.string().trim().min(1).max(200) })),
  async (c) =>
    c.json(
      serialize(await prisma.photoAlbum.create({ data: c.req.valid("json") })),
      201,
    ),
);
revision8.post("/albums/:id/share", async (c) =>
  c.json(
    await prisma.photoAlbum.update({
      where: { id: c.req.param("id") },
      data: { publicToken: randomUUID().replaceAll("-", "") },
      select: { publicToken: true },
    }),
  ),
);
revision8.delete("/albums/:id/share", async (c) => {
  await prisma.photoAlbum.update({
    where: { id: c.req.param("id") },
    data: { publicToken: null },
  });
  return c.body(null, 204);
});
revision8.post("/albums/:id/photos", async (c) => {
  const albumId = c.req.param("id");
  if (!(await prisma.photoAlbum.findUnique({ where: { id: albumId } })))
    return c.notFound();
  const body = await c.req.parseBody();
  const file = body.file;
  if (
    !(file instanceof File) ||
    !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(
      file.type,
    ) ||
    file.size > 25 * 1024 * 1024
  )
    return c.json(
      { error: "Нужна фотография JPG, PNG, WebP или GIF до 25 МБ" },
      400,
    );
  const tags = z
    .array(z.string().trim().min(1).max(50))
    .max(30)
    .parse(
      String(body.tags ?? "")
        .split(/[\s,#]+/)
        .filter(Boolean),
    );
  const pairKey = z
    .string()
    .max(200)
    .parse(String(body.pairKey ?? ""));
  const kind = z.enum(["BEFORE", "AFTER", ""]).parse(body.kind ?? "");
  await mkdir(albumDir, { recursive: true });
  const path = randomUUID();
  await Bun.write(join(albumDir, path), file);
  return c.json(
    serialize(
      await prisma.albumPhoto.create({
        data: {
          albumId,
          name: file.name.slice(0, 200),
          path,
          mime: file.type,
          tags,
          pairKey: pairKey || null,
          kind: kind || null,
        },
      }),
    ),
    201,
  );
});
revision8.get("/albums/photos/:id", async (c) => {
  const photo = await prisma.albumPhoto.findUnique({
    where: { id: c.req.param("id") },
  });
  if (!photo) return c.notFound();
  const file = Bun.file(join(albumDir, photo.path));
  if (!(await file.exists())) return c.notFound();
  return fileResponse(file, photo);
});
revision8.patch(
  "/albums/photos/:id",
  zValidator(
    "json",
    z.object({
      tags: z.array(z.string().trim().min(1).max(50)).max(30),
      pairKey: z.string().max(200).nullable(),
      kind: z.enum(["BEFORE", "AFTER"]).nullable(),
    }),
  ),
  async (c) =>
    c.json(
      serialize(
        await prisma.albumPhoto.update({
          where: { id: c.req.param("id") },
          data: c.req.valid("json"),
        }),
      ),
    ),
);
revision8.delete("/albums/photos/:id", async (c) => {
  await prisma.albumPhoto.delete({ where: { id: c.req.param("id") } });
  return c.body(null, 204);
});
