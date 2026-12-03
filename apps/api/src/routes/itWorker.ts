import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  itRunResultInput,
  IT_AI_MODELS,
  IT_DEFAULT_AI_MODEL,
  type ItAiModel,
} from "@crmbase/shared";
import { prisma } from "../db";
import { notifyItTicket } from "../lib/itNotifications";
import {
  workerAuthorized,
  IT_RUN_TIMEOUT_MS,
  itGithubConfig,
} from "../lib/itTickets";

/** Этот токен разрешает забрать согласованное задание и вернуть отчёт. Прав CRM у него нет. */
export const itWorker = new Hono();
itWorker.use("*", async (c, next) => {
  if (process.env.DEMO_MODE === "1")
    return c.json({ error: "Исполнитель отключён в демо-режиме" }, 403);
  if (
    !workerAuthorized(
      c.req.header("Authorization"),
      process.env.IT_WORKER_TOKEN,
    )
  )
    return c.json({ error: "Исполнитель не авторизован" }, 401);
  await next();
});
itWorker.use("*", bodyLimit({ maxSize: 4200000 }));

const heartbeatInput = z.object({ authenticated: z.boolean() }).strict();
itWorker.post("/heartbeat", zValidator("json", heartbeatInput), async (c) => {
  if (itGithubConfig().mode !== "subscription")
    return c.json({ error: "Исполнитель работает в другом режиме" }, 409);
  const value = {
    authenticated: c.req.valid("json").authenticated,
    lastSeen: new Date().toISOString(),
  };
  await prisma.setting.upsert({
    where: { key: "it-executor-health" },
    create: { key: "it-executor-health", value },
    update: { value },
  });
  return c.json({ ok: true });
});

/** Сервер забирает только задания, уже согласованные администратором. */
itWorker.post("/next", async (c) => {
  if (itGithubConfig().mode !== "subscription")
    return c.json({ error: "Исполнитель работает в другом режиме" }, 409);
  const cutoff = new Date(Date.now() - IT_RUN_TIMEOUT_MS);
  const review = await prisma.itRun.findFirst({
    where: {
      status: "SUCCEEDED",
      reviewStatus: "QUEUED",
      reviewedAt: { gte: cutoff },
      ticket: { status: "PR_PENDING" },
    },
    select: { id: true },
    orderBy: { reviewedAt: "asc" },
  });
  if (review) return c.json({ runId: review.id, kind: "review" });
  const run = await prisma.itRun.findFirst({
    where: {
      status: "QUEUED",
      createdAt: { gte: cutoff },
      ticket: { status: "QUEUED" },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  return c.json(run ? { runId: run.id, kind: "code" } : null);
});

itWorker.post(
  "/:id/pr-claim",
  zValidator(
    "json",
    z.object({ executionId: z.string().regex(/^\d+$/).max(30) }).strict(),
  ),
  async (c) => {
    const { executionId } = c.req.valid("json");
    const result = await prisma.$transaction(async (tx) => {
      const won = await tx.itRun.updateMany({
        where: {
          id: c.req.param("id"),
          status: "SUCCEEDED",
          reviewStatus: "QUEUED",
          reviewedAt: { gte: new Date(Date.now() - IT_RUN_TIMEOUT_MS) },
          ticket: { status: "PR_PENDING" },
        },
        data: { reviewStatus: "RUNNING", prExecutionId: executionId },
      });
      if (!won.count) return null;
      const run = await tx.itRun.findUniqueOrThrow({
        where: { id: c.req.param("id") },
        include: { ticket: { select: { number: true, title: true } } },
      });
      return {
        baseCommit: run.baseCommit,
        patch: run.patch,
        runId: run.id,
        title: `IT #${run.ticket.number}: ${run.ticket.title}`,
        summary: run.summary ?? "",
        branch: `it/fix-${run.id}`,
      };
    });
    if (!result)
      return c.json(
        {
          error:
            "Администратор не подтвердил результат или задание уже забрали",
        },
        409,
      );
    return c.json(result);
  },
);

itWorker.post(
  "/:id/pr-result",
  zValidator(
    "json",
    z
      .object({
        executionId: z.string().regex(/^\d+$/).max(30),
        status: z.enum(["SUCCEEDED", "FAILED"]),
        url: z.string().max(300).optional(),
      })
      .strict(),
  ),
  async (c) => {
    const { executionId, status, url } = c.req.valid("json");
    const prefix = `https://github.com/${itGithubConfig().repo}/pull/`;
    if (
      status === "SUCCEEDED" &&
      (!url?.startsWith(prefix) || !/^\d+$/.test(url.slice(prefix.length)))
    )
      return c.json({ error: "Некорректная ссылка GitHub" }, 400);
    const ok = await prisma.$transaction(async (tx) => {
      const run = await tx.itRun.findFirst({
        where: {
          id: c.req.param("id"),
          reviewStatus: "RUNNING",
          prExecutionId: executionId,
        },
        select: { id: true, ticketId: true },
      });
      if (!run) return false;
      const won = await tx.itRun.updateMany({
        where: {
          id: run.id,
          reviewStatus: "RUNNING",
          prExecutionId: executionId,
        },
        data: {
          reviewStatus: status,
          pullRequestUrl: status === "SUCCEEDED" ? url : null,
        },
      });
      if (!won.count) return false;
      await tx.itTicket.updateMany({
        where: { id: run.ticketId, status: "PR_PENDING" },
        data: { status: "REVIEW" },
      });
      return true;
    });
    if (!ok) return c.json({ error: "Запрос уже завершён" }, 409);
    return c.json({ ok: true });
  },
);

itWorker.post(
  "/:id/claim",
  zValidator(
    "json",
    z.object({ executionId: z.string().regex(/^\d+$/).max(30) }).strict(),
  ),
  async (c) => {
    const { executionId } = c.req.valid("json");
    const cutoff = new Date(Date.now() - IT_RUN_TIMEOUT_MS);
    const result = await prisma.$transaction(async (tx) => {
      const won = await tx.itRun.updateMany({
        where: {
          id: c.req.param("id"),
          status: "QUEUED",
          createdAt: { gte: cutoff },
          ticket: { status: "QUEUED" },
        },
        data: { status: "RUNNING", executionId, startedAt: new Date() },
      });
      if (!won.count) return null;
      const run = await tx.itRun.findUniqueOrThrow({
        where: { id: c.req.param("id") },
      });
      await tx.itTicket.update({
        where: { id: run.ticketId },
        data: { status: "RUNNING" },
      });
      const attachments = await tx.itAttachment.findMany({
        where: { ticketId: run.ticketId },
      });
      const ai =
        IT_AI_MODELS[(run.model ?? IT_DEFAULT_AI_MODEL) as ItAiModel] ??
        IT_AI_MODELS[IT_DEFAULT_AI_MODEL];
      return {
        id: run.id,
        provider: ai.provider,
        model: ai.model,
        task: run.task,
        snapshot: run.snapshot,
        baseCommit: run.baseCommit,
        images: attachments.map((a) => ({
          id: a.id,
          mime: a.mime,
          data: Buffer.from(a.data).toString("base64"),
        })),
      };
    });
    if (!result)
      return c.json(
        { error: "Задание уже забрали, отменили или оно просрочено" },
        409,
      );
    return c.json(result);
  },
);

itWorker.post(
  "/:id/result",
  zValidator("json", itRunResultInput),
  async (c) => {
    const { executionId, ...result } = c.req.valid("json");
    const ok = await prisma.$transaction(async (tx) => {
      const run = await tx.itRun.findFirst({
        where: {
          id: c.req.param("id"),
          status: "RUNNING",
          executionId,
          createdAt: { gte: new Date(Date.now() - IT_RUN_TIMEOUT_MS) },
        },
        select: { id: true, ticketId: true },
      });
      if (!run) return null;
      const won = await tx.itRun.updateMany({
        where: { id: run.id, status: "RUNNING", executionId },
        data: { ...result, finishedAt: new Date() },
      });
      if (!won.count) return null;
      await tx.itTicket.updateMany({
        where: { id: run.ticketId, status: "RUNNING" },
        data: { status: result.status === "SUCCEEDED" ? "REVIEW" : "FAILED" },
      });
      return run.ticketId;
    });
    if (!ok) return c.json({ error: "Запуск уже завершён или просрочен" }, 409);
    // Сигнал администраторам в Telegram; ошибка доставки не ломает приём отчёта
    void notifyItTicket(
      ok,
      result.status === "SUCCEEDED" ? "aiDone" : "aiFailed",
    );
    return c.json({ ok: true });
  },
);
