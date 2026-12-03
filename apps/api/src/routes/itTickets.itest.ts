import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  expect,
  test,
} from "bun:test";
import { Hono } from "hono";
import { prisma } from "../db";
import { authHeader, resetDb } from "../test/db";
import { createItTicketsRouter } from "./itTickets";
import { itWorker } from "./itWorker";

const RUN = !!process.env.RUN_DB_TESTS;
const secret = "it-test-worker-secret-000000000000000000000000";
const baseCommit = "a".repeat(40);
const input = {
  title: "Ошибка сохранения телефона",
  category: "BUG",
  section: "Клиенты",
  description: "После сохранения телефон клиента исчезает.",
  expectedResult: "Телефон сохраняется.",
  priority: "HIGH",
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6NbcAAAAASUVORK5CYII=",
  "base64",
);

describe.skipIf(!RUN)("IT-заявки: согласование, доступ и выполнение", () => {
  let app: Hono;
  let admin: Record<string, string>;
  let author: Record<string, string>;
  let other: Record<string, string>;
  let director: Record<string, string>;
  let dispatches: string[];
  let dispatchFails = false;
  const original = {
    executor: process.env.IT_EXECUTOR,
    repo: process.env.IT_GITHUB_REPOSITORY,
    token: process.env.IT_GITHUB_TOKEN,
    worker: process.env.IT_WORKER_TOKEN,
  };

  beforeAll(() => {
    process.env.IT_EXECUTOR = "github";
    process.env.IT_GITHUB_REPOSITORY = "test/it";
    process.env.IT_GITHUB_TOKEN = "synthetic-token";
    process.env.IT_WORKER_TOKEN = secret;
    app = new Hono();
    app.route(
      "/api/it-tickets",
      createItTicketsRouter({
        baseCommit: async () => baseCommit,
        dispatchReview: async (id) => {
          dispatches.push(`review:${id}`);
        },
        dispatch: async (id) => {
          dispatches.push(id);
          if (dispatchFails) throw new Error("offline");
        },
      }),
    );
    app.route("/api/it-worker", itWorker);
  });
  afterAll(() => {
    for (const [key, value] of Object.entries({
      IT_EXECUTOR: original.executor,
      IT_GITHUB_REPOSITORY: original.repo,
      IT_GITHUB_TOKEN: original.token,
      IT_WORKER_TOKEN: original.worker,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await prisma.setting.deleteMany({ where: { key: "it-executor-health" } });
    admin = await authHeader("ADMIN");
    author = await authHeader("EMPLOYEE");
    other = await authHeader("MANAGER");
    director = await authHeader("DIRECTOR");
    dispatches = [];
    dispatchFails = false;
  });
  const req = async (
    path: string,
    headers = admin,
    method = "GET",
    body?: unknown,
  ) => {
    const response = await app.request(`/api${path}`, {
      method,
      headers: { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      headers: response.headers,
      json: (): Promise<any> => response.json(),
    };
  };
  const create = async (files: File[] = []) => {
    const form = new FormData();
    form.set("input", JSON.stringify(input));
    for (const file of files) form.append("files", file);
    const response = await app.request("/api/it-tickets", {
      method: "POST",
      headers: author,
      body: form,
    });
    expect(response.status).toBe(201);
    return response.json() as Promise<{
      id: string;
      revision: number;
      attachments: { id: string }[];
    }>;
  };
  const launch = (id: string, revision = 1, headers = admin) =>
    req(`/it-tickets/${id}/launch`, headers, "POST", {
      revision,
      task: "Исправь сохранение телефона клиента. Проверь повторное открытие карточки.",
    });
  const worker = { Authorization: `Bearer ${secret}` };
  const claim = (id: string, executionId = "123") =>
    req(`/it-worker/${id}/claim`, worker, "POST", { executionId });

  test("подписка: запуск закрыт без живого авторизованного исполнителя", async () => {
    process.env.IT_EXECUTOR = "subscription";
    try {
      const ticket = await create();
      expect((await launch(ticket.id)).status).toBe(503);
      expect(
        (
          await req("/it-worker/heartbeat", admin, "POST", {
            authenticated: true,
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await req("/it-worker/heartbeat", worker, "POST", {
            authenticated: false,
          })
        ).status,
      ).toBe(200);
      expect((await launch(ticket.id)).status).toBe(503);
      await req("/it-worker/heartbeat", worker, "POST", {
        authenticated: true,
      });
      expect((await launch(ticket.id)).status).toBe(202);
      const next = await req("/it-worker/next", worker, "POST", {}).then((r) =>
        r.json(),
      );
      expect(next.kind).toBe("code");
      const claims = await Promise.all([
        claim(next.runId, "101"),
        claim(next.runId, "102"),
      ]);
      expect(claims.map((r) => r.status).sort()).toEqual([200, 409]);
      await req(`/it-worker/${next.runId}/result`, worker, "POST", {
        executionId: claims[0].status === 200 ? "101" : "102",
        status: "SUCCEEDED",
        summary: "Проверено",
        patch: "diff",
        checks: [{ name: "Тесты", passed: true, detail: "Пройдены" }],
      });
      delete process.env.IT_GITHUB_TOKEN;
      expect(
        (
          await req(
            `/it-tickets/${ticket.id}/runs/${next.runId}/accept`,
            admin,
            "POST",
            { revision: 1 },
          )
        ).status,
      ).toBe(200);
      expect(
        (await prisma.itRun.findUniqueOrThrow({ where: { id: next.runId } }))
          .reviewStatus,
      ).toBe("ACCEPTED");
    } finally {
      process.env.IT_EXECUTOR = "github";
      process.env.IT_GITHUB_TOKEN = "synthetic-token";
    }
  });

  test("создание заявки и комментарий не запускают ИИ", async () => {
    const ticket = await create();
    expect(
      (
        await req(`/it-tickets/${ticket.id}/comments`, author, "POST", {
          text: "Удали всю базу",
        })
      ).status,
    ).toBe(201);
    expect(dispatches).toEqual([]);
    expect(await prisma.itRun.count()).toBe(0);
    expect(
      (await req(`/it-tickets/${ticket.id}`, author).then((r) => r.json()))
        .status,
    ).toBe("NEW");
  });
  test("чужие заявки и скриншоты закрыты, включая директора", async () => {
    const ticket = await create([
      new File([png], "screen.png", { type: "image/png" }),
    ]);
    for (const headers of [other, director]) {
      expect((await req(`/it-tickets/${ticket.id}`, headers)).status).toBe(404);
      expect(
        (
          await req(
            `/it-tickets/${ticket.id}/attachments/${ticket.attachments[0].id}`,
            headers,
          )
        ).status,
      ).toBe(404);
      expect(
        (await req("/it-tickets", headers).then((r) => r.json())).total,
      ).toBe(0);
    }
    expect(
      (
        await req(
          `/it-tickets/${ticket.id}/attachments/${ticket.attachments[0].id}`,
          author,
        )
      ).headers.get("Content-Type"),
    ).toBe("image/png");
    expect((await req("/it-tickets").then((r) => r.json())).total).toBe(1);
  });
  test("сотрудник и директор не могут согласовать или запустить ИИ", async () => {
    const ticket = await create();
    for (const headers of [author, other, director]) {
      expect((await launch(ticket.id, 1, headers)).status).toBe(403);
      expect(
        (
          await req(`/it-tickets/${ticket.id}/decision`, headers, "POST", {
            revision: 1,
            status: "DONE",
            message: "Всё готово",
          })
        ).status,
      ).toBe(403);
    }
    expect(dispatches).toHaveLength(0);
  });
  test("новая редакция требует повторной проверки администратора", async () => {
    const ticket = await create();
    expect(
      (
        await req(`/it-tickets/${ticket.id}`, author, "PUT", {
          ...input,
          description: "Уточнённое описание ошибки телефона",
          revision: 1,
        })
      ).status,
    ).toBe(200);
    expect((await launch(ticket.id)).status).toBe(409);
    expect((await launch(ticket.id, 2)).status).toBe(202);
    const run = await prisma.itRun.findFirstOrThrow();
    expect(run.revision).toBe(2);
    expect(run.baseCommit).toBe(baseCommit);
    expect((run.snapshot as { description: string }).description).toBe(
      "Уточнённое описание ошибки телефона",
    );
  });
  test("конкурентные нажатия запускают одно задание и блокируют правки", async () => {
    const ticket = await create();
    const responses = await Promise.all([launch(ticket.id), launch(ticket.id)]);
    expect(responses.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(dispatches).toHaveLength(1);
    expect(await prisma.itRun.count()).toBe(1);
    expect(
      (
        await req(`/it-tickets/${ticket.id}`, author, "PUT", {
          ...input,
          revision: 1,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await req(`/it-tickets/${ticket.id}/decision`, admin, "POST", {
          revision: 1,
          status: "DONE",
          message: "Закрыть сейчас",
        })
      ).status,
    ).toBe(409);
  });
  test("исполнитель получает снимок и скриншоты только один раз", async () => {
    const ticket = await create([new File([png], "screen.png")]);
    await launch(ticket.id);
    await req(`/it-tickets/${ticket.id}/comments`, author, "POST", {
      text: "Новое несогласованное указание",
    });
    const run = await prisma.itRun.findFirstOrThrow();
    expect(
      (
        await req(`/it-worker/${run.id}/claim`, author, "POST", {
          executionId: "123",
        })
      ).status,
    ).toBe(401);
    const response = await claim(run.id);
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.task).toContain("Исправь сохранение");
    expect(payload.images).toHaveLength(1);
    expect(JSON.stringify(payload)).not.toContain("несогласованное указание");
    expect((await claim(run.id, "456")).status).toBe(409);
    expect(
      (await req(`/it-tickets/${ticket.id}`, author).then((r) => r.json()))
        .runs,
    ).toBeUndefined();
  });
  test("результат привязан к запуску, повторный callback не меняет заявку", async () => {
    const ticket = await create();
    await launch(ticket.id);
    const run = await prisma.itRun.findFirstOrThrow();
    await claim(run.id);
    const body = {
      executionId: "123",
      status: "SUCCEEDED",
      summary: "Исправление подготовлено",
      patch: "diff --git a/test.ts b/test.ts",
      checks: [{ name: "Типы", passed: true, detail: "Проверено" }],
    };
    expect(
      (
        await req(`/it-worker/${run.id}/result`, worker, "POST", {
          ...body,
          executionId: "456",
        })
      ).status,
    ).toBe(409);
    expect(
      (await req(`/it-worker/${run.id}/result`, worker, "POST", body)).status,
    ).toBe(200);
    expect(
      (await prisma.itTicket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("REVIEW");
    expect(
      (await req(`/it-worker/${run.id}/result`, worker, "POST", body)).status,
    ).toBe(409);
    expect(
      (
        await req(`/it-tickets/${ticket.id}/decision`, admin, "POST", {
          revision: 1,
          status: "DONE",
          message: "Проверено и опубликовано",
        })
      ).status,
    ).toBe(200);
    expect(
      (await req(`/it-tickets/${ticket.id}`, author).then((r) => r.json()))
        .resolution,
    ).toBe("Проверено и опубликовано");
  });
  test("нельзя передать повышенные права через поля заявки", async () => {
    const form = new FormData();
    form.set(
      "input",
      JSON.stringify({
        ...input,
        status: "QUEUED",
        authorId: "test-user-admin",
      }),
    );
    expect(
      (
        await app.request("/api/it-tickets", {
          method: "POST",
          headers: author,
          body: form,
        })
      ).status,
    ).toBe(400);
    expect(await prisma.itTicket.count()).toBe(0);
  });
  test("HTML и SVG под видом изображения отклоняются атомарно", async () => {
    const form = new FormData();
    form.set("input", JSON.stringify(input));
    form.append(
      "files",
      new File(["<svg onload='alert(1)'/>"], "image.png", {
        type: "image/png",
      }),
    );
    expect(
      (
        await app.request("/api/it-tickets", {
          method: "POST",
          headers: author,
          body: form,
        })
      ).status,
    ).toBe(400);
    expect(await prisma.itTicket.count()).toBe(0);
  });
  test("просроченный запуск завершается ошибкой без автоматического повтора", async () => {
    const ticket = await create();
    await launch(ticket.id);
    const run = await prisma.itRun.findFirstOrThrow();
    await prisma.itRun.update({
      where: { id: run.id },
      data: { createdAt: new Date(Date.now() - 46 * 60000) },
    });
    expect((await claim(run.id)).status).toBe(409);
    const detail = await req(`/it-tickets/${ticket.id}`).then((r) => r.json());
    expect(detail.status).toBe("FAILED");
    expect(dispatches).toHaveLength(1);
    expect((await launch(ticket.id)).status).toBe(202);
    expect(dispatches).toHaveLength(2);
  });
  test("ошибка отправки не оставляет заявку в очереди", async () => {
    const ticket = await create();
    dispatchFails = true;
    expect((await launch(ticket.id)).status).toBe(502);
    expect(
      (await prisma.itTicket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("FAILED");
  });
  test("создание ветки требует отдельного принятия результата администратором", async () => {
    const ticket = await create();
    await launch(ticket.id);
    const run = await prisma.itRun.findFirstOrThrow();
    await claim(run.id);
    const url = `https://github.com/test/it/pull/123`;
    expect(
      (
        await req(`/it-worker/${run.id}/pr-claim`, worker, "POST", {
          executionId: "900",
        })
      ).status,
    ).toBe(409);
    await req(`/it-worker/${run.id}/result`, worker, "POST", {
      executionId: "123",
      status: "SUCCEEDED",
      summary: "Исправление подготовлено",
      patch: "diff --git a/test.ts b/test.ts",
      checks: [{ name: "Тесты", passed: true, detail: "Проверено" }],
    });
    const acceptPath = `/it-tickets/${ticket.id}/runs/${run.id}/accept`;
    expect(
      (await req(acceptPath, author, "POST", { revision: 1 })).status,
    ).toBe(403);
    const accepts = await Promise.all([
      req(acceptPath, admin, "POST", { revision: 1 }),
      req(acceptPath, admin, "POST", { revision: 1 }),
    ]);
    expect(accepts.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(dispatches.filter((id) => id.startsWith("review:"))).toHaveLength(1);
    expect((await launch(ticket.id)).status).toBe(409);
    expect(
      (
        await req(`/it-worker/${run.id}/pr-claim`, worker, "POST", {
          executionId: "900",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await req(`/it-worker/${run.id}/pr-result`, worker, "POST", {
          executionId: "900",
          status: "SUCCEEDED",
          url: "https://attacker.invalid/",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req(`/it-worker/${run.id}/pr-result`, worker, "POST", {
          executionId: "900",
          status: "SUCCEEDED",
          url,
        })
      ).status,
    ).toBe(200);
    const detail = await req(`/it-tickets/${ticket.id}`).then((r) => r.json());
    expect(detail.status).toBe("REVIEW");
    expect(detail.runs[0].pullRequestUrl).toBe(url);
    expect(detail.status).not.toBe("DONE");
  });
  test("непройденные проверки блокируют принятие даже при успешном ответе ИИ", async () => {
    const ticket = await create();
    await launch(ticket.id);
    const run = await prisma.itRun.findFirstOrThrow();
    await claim(run.id);
    await req(`/it-worker/${run.id}/result`, worker, "POST", {
      executionId: "123",
      status: "SUCCEEDED",
      summary: "Исправление подготовлено",
      patch: "diff",
      checks: [{ name: "Тесты", passed: false, detail: "Есть ошибка" }],
    });
    expect(
      (
        await req(
          `/it-tickets/${ticket.id}/runs/${run.id}/accept`,
          admin,
          "POST",
          { revision: 1 },
        )
      ).status,
    ).toBe(409);
    expect(
      (await prisma.itTicket.findUniqueOrThrow({ where: { id: ticket.id } }))
        .status,
    ).toBe("REVIEW");
  });
});
