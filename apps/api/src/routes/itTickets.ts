import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  IT_ACTIVE_STATUSES,
  IT_MAX_IMAGES,
  IT_MAX_IMAGE_BYTES,
  IT_RUNNABLE_STATUSES,
  itCommentInput,
  itDecisionInput,
  itLaunchInput,
  itTicketInput,
} from "@crmbase/shared";
import { prisma } from "../db";
import { requireAuth, requireRole } from "../auth";
import { serialize } from "../lib/serialize";
import { notifyItTicket } from "../lib/itNotifications";
import { itExecutionAvailable } from "../lib/itExecutorHealth";
import {
  dispatchItRun,
  dispatchItReview,
  imageMime,
  itBaseCommit,
  itGithubConfig,
  IT_RUN_TIMEOUT_MS,
} from "../lib/itTickets";

const attachmentSelect = {
  id: true,
  name: true,
  mime: true,
  size: true,
} as const;
const ticketInclude = {
  author: { select: { id: true, name: true } },
  attachments: { select: attachmentSelect },
} as const;
const editInput = itTicketInput.extend({
  revision: z.number().int().positive(),
});

function conflict(): never {
  throw new HTTPException(409, {
    message: "Заявка изменилась. Обновите её и проверьте материалы заново.",
  });
}

/** Зависшие задания завершаются ошибкой, но никогда не запускаются повторно сами. */
export async function expireItRuns() {
  const cutoff = new Date(Date.now() - IT_RUN_TIMEOUT_MS);
  await prisma.$transaction(async (tx) => {
    const expiredReviews = await tx.itRun.findMany({
      where: {
        reviewStatus: { in: ["QUEUED", "RUNNING"] },
        reviewedAt: { lt: cutoff },
      },
      select: { id: true, ticketId: true },
      take: 100,
    });
    for (const run of expiredReviews) {
      const won = await tx.itRun.updateMany({
        where: { id: run.id, reviewStatus: { in: ["QUEUED", "RUNNING"] } },
        data: { reviewStatus: "FAILED" },
      });
      if (won.count)
        await tx.itTicket.updateMany({
          where: { id: run.ticketId, status: "PR_PENDING" },
          data: { status: "REVIEW" },
        });
    }
    const expired = await tx.itRun.findMany({
      where: {
        status: { in: ["QUEUED", "RUNNING"] },
        createdAt: { lt: cutoff },
      },
      select: { id: true, ticketId: true },
      take: 100,
    });
    for (const run of expired) {
      const won = await tx.itRun.updateMany({
        where: { id: run.id, status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "FAILED",
          summary:
            "Исполнитель не вернул результат за 45 минут. Повторный запуск разрешает администратор.",
          finishedAt: new Date(),
        },
      });
      if (won.count)
        await tx.itTicket.updateMany({
          where: { id: run.ticketId, status: { in: ["QUEUED", "RUNNING"] } },
          data: { status: "FAILED" },
        });
    }
  });
}

export function createItTicketsRouter(
  deps: {
    baseCommit: typeof itBaseCommit;
    dispatch: typeof dispatchItRun;
    dispatchReview?: typeof dispatchItReview;
  } = { baseCommit: itBaseCommit, dispatch: dispatchItRun },
) {
  const router = new Hono();
  router.onError((err, c) => {
    if (err instanceof HTTPException)
      return c.json({ error: err.message }, err.status);
    throw err;
  });
  router.use("*", requireAuth);
  router.get("/config", requireRole("ADMIN"), async (c) =>
    c.json({
      ...(await itExecutionAvailable()),
      provider: "OpenAI Codex",
      executor: itGithubConfig().mode,
      canPublish:
        itGithubConfig().mode === "github" || !!itGithubConfig().token,
    }),
  );

  router.get("/", async (c) => {
    await expireItRuns();
    const user = c.get("user");
    const status = c.req.query("status");
    const page = Math.max(
      1,
      Math.min(10000, Math.floor(Number(c.req.query("page")) || 1)),
    );
    const where = {
      ...(user.role === "ADMIN" ? {} : { authorId: user.sub }),
      ...(status ? { status } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.itTicket.findMany({
        where,
        include: ticketInclude,
        orderBy: { createdAt: "desc" },
        take: 30,
        skip: (page - 1) * 30,
      }),
      prisma.itTicket.count({ where }),
    ]);
    return c.json(serialize({ items, total, page }));
  });

  router.post(
    "/",
    bodyLimit({
      maxSize: IT_MAX_IMAGES * IT_MAX_IMAGE_BYTES + 100000,
      onError: (c) =>
        c.json({ error: "Скриншоты превышают допустимый размер" }, 413),
    }),
    async (c) => {
      const form = await c.req.formData();
      let raw: unknown;
      try {
        raw = JSON.parse(String(form.get("input")));
      } catch {
        return c.json({ error: "Не удалось прочитать заявку" }, 400);
      }
      const parsed = itTicketInput.safeParse(raw);
      if (!parsed.success)
        return c.json(
          { error: "Проверьте тему, раздел и описание заявки" },
          400,
        );
      const files = form.getAll("files");
      if (files.length > IT_MAX_IMAGES)
        return c.json({ error: "Можно приложить до 5 скриншотов" }, 400);
      const images = [];
      for (const file of files) {
        if (!(file instanceof File) || file.size > IT_MAX_IMAGE_BYTES)
          return c.json(
            { error: "Каждый скриншот должен быть не больше 5 МБ" },
            400,
          );
        const data = new Uint8Array(await file.arrayBuffer());
        const mime = imageMime(data);
        if (!mime)
          return c.json({ error: "Разрешены скриншоты PNG, JPEG и WebP" }, 400);
        images.push({
          name: Array.from(file.name, (char) =>
            char.charCodeAt(0) < 32 || char === "/" || char === "\\"
              ? "_"
              : char,
          )
            .join("")
            .slice(0, 160),
          mime,
          size: data.length,
          data,
        });
      }
      const ticket = await prisma.itTicket.create({
        data: {
          ...parsed.data,
          authorId: c.get("user").sub,
          attachments: { create: images },
        },
        include: ticketInclude,
      });
      return c.json(serialize(ticket), 201);
    },
  );

  router.get("/:id", async (c) => {
    await expireItRuns();
    const user = c.get("user");
    const ticket = await prisma.itTicket.findFirst({
      where: {
        id: c.req.param("id"),
        ...(user.role === "ADMIN" ? {} : { authorId: user.sub }),
      },
      include: {
        ...ticketInclude,
        comments: {
          orderBy: { createdAt: "asc" },
          select: { id: true, text: true, createdAt: true, authorName: true },
        },
        ...(user.role === "ADMIN"
          ? { runs: { orderBy: { createdAt: "desc" as const }, take: 10 } }
          : {}),
      },
    });
    if (!ticket) return c.json({ error: "Заявка не найдена" }, 404);
    return c.json(serialize(ticket));
  });

  router.get("/:id/attachments/:attachmentId", async (c) => {
    const user = c.get("user");
    const attachment = await prisma.itAttachment.findFirst({
      where: {
        id: c.req.param("attachmentId"),
        ticketId: c.req.param("id"),
        ticket: user.role === "ADMIN" ? {} : { authorId: user.sub },
      },
    });
    if (!attachment) return c.json({ error: "Скриншот не найден" }, 404);
    return new Response(attachment.data, {
      headers: {
        "Content-Type": attachment.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  router.put("/:id", zValidator("json", editInput), async (c) => {
    const user = c.get("user");
    const { revision, ...data } = c.req.valid("json");
    const updated = await prisma.itTicket.updateMany({
      where: {
        id: c.req.param("id"),
        authorId: user.sub,
        revision,
        status: { in: ["NEW", "NEEDS_INFO"] },
      },
      data: {
        ...data,
        status: "NEW",
        revision: { increment: 1 },
        resolution: null,
      },
    });
    if (!updated.count) conflict();
    return c.json({ ok: true });
  });

  router.post(
    "/:id/comments",
    zValidator("json", itCommentInput),
    async (c) => {
      const user = c.get("user");
      const ticket = await prisma.itTicket.findFirst({
        where: {
          id: c.req.param("id"),
          ...(user.role === "ADMIN" ? {} : { authorId: user.sub }),
        },
        select: { id: true },
      });
      if (!ticket) return c.json({ error: "Заявка не найдена" }, 404);
      const comment = await prisma.itComment.create({
        data: {
          ticketId: ticket.id,
          authorId: user.sub,
          authorName: user.name,
          text: c.req.valid("json").text,
        },
      });
      return c.json(serialize(comment), 201);
    },
  );

  router.post(
    "/:id/decision",
    requireRole("ADMIN"),
    zValidator("json", itDecisionInput),
    async (c) => {
      const { revision, status, message } = c.req.valid("json");
      const user = c.get("user");
      await prisma.$transaction(async (tx) => {
        const updated = await tx.itTicket.updateMany({
          where: {
            id: c.req.param("id"),
            revision,
            status: { notIn: IT_ACTIVE_STATUSES },
            runs: { none: { reviewStatus: { in: ["QUEUED", "RUNNING"] } } },
          },
          data: { status, resolution: message, revision: { increment: 1 } },
        });
        if (!updated.count) conflict();
        await tx.itComment.create({
          data: {
            ticketId: c.req.param("id"),
            authorId: user.sub,
            authorName: user.name,
            text: message,
          },
        });
      });
      // Автор заявки узнаёт в Telegram, что его заявка решена
      if (status === "DONE") void notifyItTicket(c.req.param("id"), "resolved");
      return c.json({ ok: true });
    },
  );

  router.post(
    "/:id/launch",
    requireRole("ADMIN"),
    zValidator("json", itLaunchInput),
    async (c) => {
      if (!(await itExecutionAvailable()).configured)
        return c.json(
          {
            error:
              "Codex ещё не подключён. Проверьте службу исполнителя и вход через подписку ChatGPT.",
          },
          503,
        );
      await expireItRuns();
      const { revision, task, model } = c.req.valid("json");
      let baseCommit: string;
      try {
        baseCommit = await deps.baseCommit();
      } catch {
        return c.json(
          {
            error:
              "Не удалось получить версию кода из GitHub. Проверьте подключение.",
          },
          502,
        );
      }
      const run = await prisma.$transaction(async (tx) => {
        const updated = await tx.itTicket.updateMany({
          where: {
            id: c.req.param("id"),
            revision,
            status: { in: IT_RUNNABLE_STATUSES },
            runs: { none: { reviewStatus: { in: ["QUEUED", "RUNNING"] } } },
          },
          data: { status: "QUEUED", resolution: null },
        });
        if (!updated.count) conflict();
        const ticket = await tx.itTicket.findUniqueOrThrow({
          where: { id: c.req.param("id") },
          include: ticketInclude,
        });
        return tx.itRun.create({
          data: {
            ticketId: ticket.id,
            revision,
            task,
            model,
            baseCommit,
            approvedBy: c.get("user").sub,
            snapshot: {
              title: ticket.title,
              category: ticket.category,
              section: ticket.section,
              description: ticket.description,
              expectedResult: ticket.expectedResult,
              pagePath: ticket.pagePath,
              attachments: ticket.attachments,
            },
          },
        });
      });
      try {
        await deps.dispatch(run.id);
      } catch {
        await prisma.$transaction(async (tx) => {
          const failed = await tx.itRun.updateMany({
            where: { id: run.id, status: "QUEUED" },
            data: {
              status: "FAILED",
              summary:
                "Не удалось отправить задание в GitHub Actions. Проверьте настройку исполнителя.",
              finishedAt: new Date(),
            },
          });
          if (failed.count)
            await tx.itTicket.updateMany({
              where: { id: run.ticketId, status: "QUEUED" },
              data: { status: "FAILED" },
            });
        });
        return c.json(
          {
            error:
              "GitHub не подтвердил запуск. Обновите заявку перед повторной попыткой.",
          },
          502,
        );
      }
      return c.json({ id: run.id, status: "QUEUED" }, 202);
    },
  );
  router.post(
    "/:id/runs/:runId/accept",
    requireRole("ADMIN"),
    zValidator(
      "json",
      z.object({ revision: z.number().int().positive() }).strict(),
    ),
    async (c) => {
      if (!itGithubConfig().enabled)
        return c.json({ error: "Исполнитель Codex не настроен" }, 503);
      const { revision } = c.req.valid("json");
      const runId = c.req.param("runId");
      const manual =
        itGithubConfig().mode === "subscription" && !itGithubConfig().token;
      await prisma.$transaction(async (tx) => {
        const locked = await tx.itTicket.updateMany({
          where: { id: c.req.param("id"), revision, status: "REVIEW" },
          data: { status: "PR_PENDING" },
        });
        if (!locked.count) conflict();
        const ticket = await tx.itTicket.findUnique({
          where: { id: c.req.param("id") },
          include: { runs: { orderBy: { createdAt: "desc" }, take: 1 } },
        });
        const latest = ticket?.runs[0];
        if (
          !latest ||
          latest.id !== runId ||
          latest.status !== "SUCCEEDED" ||
          !latest.patch ||
          !Array.isArray(latest.checks) ||
          !latest.checks.length ||
          latest.checks.some(
            (check) =>
              !check ||
              typeof check !== "object" ||
              Array.isArray(check) ||
              check.passed !== true,
          )
        )
          conflict();
        const won = await tx.itRun.updateMany({
          where: {
            id: runId,
            OR: [{ reviewStatus: null }, { reviewStatus: "FAILED" }],
          },
          data: {
            reviewStatus: manual ? "ACCEPTED" : "QUEUED",
            reviewedBy: c.get("user").sub,
            reviewedAt: new Date(),
          },
        });
        if (!won.count) conflict();
        if (manual)
          await tx.itTicket.update({
            where: { id: c.req.param("id") },
            data: { status: "REVIEW" },
          });
      });
      if (manual) return c.json({ ok: true, manualPublication: true });
      try {
        await (deps.dispatchReview ?? dispatchItReview)(runId);
      } catch {
        await prisma.$transaction(async (tx) => {
          const won = await tx.itRun.updateMany({
            where: { id: runId, reviewStatus: "QUEUED" },
            data: { reviewStatus: "FAILED" },
          });
          if (won.count)
            await tx.itTicket.updateMany({
              where: { id: c.req.param("id"), status: "PR_PENDING" },
              data: { status: "REVIEW" },
            });
        });
        return c.json(
          {
            error:
              "GitHub не подтвердил создание запроса на публикацию. Обновите заявку перед повтором.",
          },
          502,
        );
      }
      return c.json({ ok: true }, 202);
    },
  );
  return router;
}

export const itTickets = createItTicketsRouter();
