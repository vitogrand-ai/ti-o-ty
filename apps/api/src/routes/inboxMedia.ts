import { Hono } from "hono";
import { messageAttachment } from "@crmbase/shared";
import { requireAuth, requireStaff } from "../auth";
import { prisma } from "../db";
import { safeMediaUrl } from "../lib/incomingMedia";
import { fetchTelegramMedia } from "../connectors/telegram";

export const inboxMedia = new Hono();
inboxMedia.use("*", requireAuth, requireStaff);
inboxMedia.get("/:messageId/:index", async (c) => {
  const message = await prisma.message.findUnique({
    where: { id: c.req.param("messageId") },
    select: { attachments: true },
  });
  const parsed = messageAttachment.array().safeParse(message?.attachments);
  const index = Number(c.req.param("index"));
  if (
    !parsed.success ||
    !Number.isInteger(index) ||
    index < 0 ||
    !parsed.data[index]
  )
    return c.notFound();
  const att = parsed.data[index];
  let upstream: Response;
  try {
    if (att.url.startsWith("telegram:"))
      upstream = await fetchTelegramMedia(att.url.slice(9));
    else {
      let url = safeMediaUrl(att.url);
      if (!url)
        return c.json({ error: "Источник файла не поддерживается" }, 400);
      let response: Response | undefined;
      for (let i = 0; i < 4; i++) {
        response = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(20000),
        });
        if (response.status < 300 || response.status >= 400) break;
        const location = response.headers.get("location");
        await response.body?.cancel();
        url = location ? safeMediaUrl(new URL(location, url).href) : null;
        if (!url)
          return c.json({ error: "Небезопасное перенаправление файла" }, 400);
      }
      upstream = response!;
    }
    if (!upstream.ok || !upstream.body)
      return c.json(
        {
          error:
            "Файл недоступен в канале. Попросите клиента отправить его повторно.",
        },
        502,
      );
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 25 * 1024 * 1024) {
        await reader.cancel();
        return c.json({ error: "Файл больше 25 МБ" }, 413);
      }
      chunks.push(value);
    }
    const type =
      upstream.headers.get("content-type") ?? "application/octet-stream";
    return new Response(new Blob(chunks, { type }), {
      headers: {
        "Content-Type": type,
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(att.name ?? "file"),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return c.json(
      { error: "Не удалось загрузить вложение. Повторите действие." },
      502,
    );
  }
});
