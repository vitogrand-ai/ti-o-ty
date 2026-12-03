import { afterEach, describe, expect, test } from "bun:test";
import {
  imageMime,
  workerAuthorized,
  itGithubConfig,
  itBaseCommit,
  dispatchItRun,
} from "./itTickets";
import {
  IT_MAX_IMAGE_BYTES,
  itTicketInput,
  itLaunchInput,
} from "@crmbase/shared";

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of [
    "IT_GITHUB_REPOSITORY",
    "IT_GITHUB_TOKEN",
    "IT_WORKER_TOKEN",
    "IT_GITHUB_REF",
    "IT_EXECUTOR",
    "DEMO_MODE",
  ]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
function configured() {
  process.env.IT_EXECUTOR = "github";
  process.env.DEMO_MODE = "0";
  process.env.IT_GITHUB_REPOSITORY = "test/it";
  process.env.IT_GITHUB_TOKEN = "synthetic-token";
  process.env.IT_WORKER_TOKEN = "synthetic-worker-token-0000000000000000";
}

describe("IT: границы доступа и входные данные", () => {
  test("Codex выбран по умолчанию; неподключённые модели отклоняются", () => {
    expect(
      itLaunchInput.parse({ revision: 1, task: "Проверь сохранение заявки" })
        .model,
    ).toBe("codex");
    expect(
      itLaunchInput.safeParse({
        revision: 1,
        task: "Проверь сохранение заявки",
        model: "unknown-provider",
      }).success,
    ).toBe(false);
  });
  test("токен исполнителя отсутствует, короткий или неверный — доступ закрыт", () => {
    const token = "a".repeat(32);
    expect(workerAuthorized(`Bearer ${token}`, token)).toBe(true);
    expect(workerAuthorized(undefined, token)).toBe(false);
    expect(workerAuthorized("Bearer short", "short")).toBe(false);
    expect(workerAuthorized(`Basic ${token}`, token)).toBe(false);
    expect(workerAuthorized(`Bearer ${"b".repeat(32)}`, token)).toBe(false);
    expect(workerAuthorized("Bearer x", token)).toBe(false);
    expect(workerAuthorized(`Bearer ${token}`, undefined)).toBe(false);
  });
  test("тип изображения определяется по содержимому", () => {
    expect(imageMime(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      "image/png",
    );
    expect(imageMime(new Uint8Array([255, 216, 255]))).toBe("image/jpeg");
    expect(imageMime(Buffer.from("RIFF1234WEBP"))).toBe("image/webp");
    expect(imageMime(Buffer.from("<svg/>"))).toBeNull();
    expect(imageMime(new Uint8Array(0))).toBeNull();
    expect(imageMime(new Uint8Array(IT_MAX_IMAGE_BYTES + 1))).toBeNull();
  });
  test("настройка запуска закрыта без всех секретов", () => {
    delete process.env.IT_WORKER_TOKEN;
    expect(itGithubConfig().enabled).toBe(false);
    configured();
    expect(itGithubConfig().enabled).toBe(true);
    process.env.DEMO_MODE = "1";
    expect(itGithubConfig().enabled).toBe(false);
    process.env.DEMO_MODE = "0";
    process.env.IT_GITHUB_REPOSITORY = "https://attacker.invalid/repo";
    expect(itGithubConfig().enabled).toBe(false);
  });
  test("заявка не принимает поля прав и скрытые команды запуска", () => {
    expect(
      itTicketInput.safeParse({
        title: "Ошибка",
        section: "Склад",
        category: "BUG",
        description: "Не сохраняется карточка",
        status: "QUEUED",
      }).success,
    ).toBe(false);
    expect(
      itLaunchInput.safeParse({ revision: 1, task: "Исправь карточку" })
        .success,
    ).toBe(true);
    expect(
      itLaunchInput.safeParse({ revision: 0, task: "Исправь карточку" })
        .success,
    ).toBe(false);
  });
  test("версия кода приходит только с настроенного GitHub", async () => {
    configured();
    process.env.IT_GITHUB_REF = "release/test";
    globalThis.fetch = (async (
      url: string | URL | Request,
      options?: RequestInit,
    ) => {
      expect(String(url)).toBe(
        "https://api.github.com/repos/test/it/commits/release%2Ftest",
      );
      expect(new Headers(options?.headers).get("Authorization")).toBe(
        "Bearer synthetic-token",
      );
      return Response.json({ sha: "a".repeat(40) });
    }) as typeof fetch;
    expect(await itBaseCommit()).toBe("a".repeat(40));
  });
  test("неверная версия кода отклоняется", async () => {
    configured();
    globalThis.fetch = (async () =>
      Response.json({ sha: "../../main" })) as unknown as typeof fetch;
    await expect(itBaseCommit()).rejects.toThrow("версию кода");
  });
  test("запуск отправляет только ID согласованного задания", async () => {
    configured();
    globalThis.fetch = (async (_url: unknown, options?: RequestInit) => {
      expect(options?.method).toBe("POST");
      expect(JSON.parse(String(options?.body))).toEqual({
        ref: process.env.IT_GITHUB_REF || "main",
        inputs: { run_id: "run-test" },
      });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    await dispatchItRun("run-test");
  });
  test("недоступный GitHub и отключённый исполнитель возвращают ошибку", async () => {
    configured();
    globalThis.fetch = (async () =>
      new Response("denied", { status: 403 })) as unknown as typeof fetch;
    await expect(dispatchItRun("run-test")).rejects.toThrow("403");
    delete process.env.IT_GITHUB_TOKEN;
    await expect(dispatchItRun("run-test")).rejects.toThrow("не настроен");
  });
});
