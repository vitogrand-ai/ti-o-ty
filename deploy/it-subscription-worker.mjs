/** Исполнитель по подписке. Рабочая CRM и её секреты не передаются Codex. */
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, mkdtemp, copyFile, cp, rm } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const control = resolve(root, "../.github/scripts/it-codex-control.mjs");
const helper = "/usr/local/sbin/tiocrm-it-sandbox";
const repo = process.env.IT_GITHUB_REPOSITORY || "vitogrand-ai/ti-o-ty";
const ref = process.env.IT_GITHUB_REF || "feature/dorabotka-7";
const crmUrl = new URL(process.env.IT_CRM_URL || "http://127.0.0.1:3002");
const token = process.env.IT_WORKER_TOKEN;
if (process.getuid?.() === 0) throw new Error("Исполнитель не должен работать от root");
if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token || token.length < 32) throw new Error("Проверьте настройки исполнителя");
if (crmUrl.username || crmUrl.password || crmUrl.search || crmUrl.hash || crmUrl.pathname !== "/" || (crmUrl.protocol !== "https:" && !(crmUrl.protocol === "http:" && crmUrl.hostname === "127.0.0.1"))) throw new Error("Недопустимый адрес CRM");

function safeEnv(home, temporary) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: temporary,
    CI: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY, https_proxy: process.env.HTTPS_PROXY } : {}),
    ...(process.env.HTTP_PROXY ? { HTTP_PROXY: process.env.HTTP_PROXY, http_proxy: process.env.HTTP_PROXY } : {}),
    NO_PROXY: "localhost,127.0.0.1",
  };
}

function run(args, cwd, env, timeout = 120_000, input) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(args[0], args.slice(1), { cwd, env, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let settled = false;
    const stop = () => { try { process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
    const timer = setTimeout(stop, timeout);
    const collect = data => { if (output.length < 2_000_000) output += data.toString(); else stop(); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", error => { clearTimeout(timer); settled = true; reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (settled) return;
      if (code === 0) resolvePromise(output);
      else reject(new Error(`${args[0]} завершился с кодом ${code}: ${output.slice(-1200)}`));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function crm(path, body = {}) {
  const response = await fetch(new URL(`/api/it-worker/${path}`, crmUrl), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`CRM: ${response.status}`);
  return response.json();
}

async function authenticated() {
  try {
    const output = await run(["sudo", "-n", helper, "login-status"], root, safeEnv(process.env.HOME, tmpdir()), 15_000);
    return /ChatGPT/i.test(output) && /logged in/i.test(output);
  } catch { return false; }
}

async function clone(checkout, commit, temporary) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Некорректная версия кода");
  const env = safeEnv(join(temporary, "it-home"), temporary);
  await run(["git", "-c", "core.hooksPath=/dev/null", "clone", "--no-checkout", "--depth", "1", "--branch", ref, `https://github.com/${repo}.git`, checkout], temporary, env);
  await run(["git", "-c", "core.hooksPath=/dev/null", "fetch", "--depth", "1", "origin", commit], checkout, env);
  await run(["git", "-c", "core.hooksPath=/dev/null", "checkout", "--detach", commit], checkout, env);
}

async function execute(job) {
  const executionId = String(Date.now());
  if (!/^[a-z0-9]{10,40}$/.test(job.runId) || !["code", "review"].includes(job.kind)) throw new Error("Некорректное задание");
  const review = job.kind === "review";
  const input = await crm(`${job.runId}/${review ? "pr-claim" : "claim"}`, { executionId });
  const temporary = await mkdtemp(join(tmpdir(), "tiocrm-it-"));
  const checkout = join(temporary, "checkout");
  const env = { ...safeEnv(join(temporary, "it-home"), temporary), RUNNER_TEMP: temporary, GITHUB_OUTPUT: join(temporary, "outputs"), IT_SANITIZE_CHECKOUT: "1", IT_SUBSCRIPTION_CHECKOUT: checkout };
  const controller = async (command, extra = {}) => run([process.execPath, control, command], checkout, { ...env, ...extra }, 12 * 60_000);
  let result = { status: "FAILED", summary: "Исполнитель не завершил задание", patch: "", checks: [] };
  let reported = false;
  try {
    await mkdir(env.HOME, { recursive: true });
    await clone(checkout, input.baseCommit, temporary);
    if (review) {
      if (!process.env.IT_GITHUB_TOKEN) throw new Error("Для создания PR нужен отдельный токен GitHub с правами записи");
      await mkdir(join(temporary, "it-accepted"));
      await writeFile(join(temporary, "it-accepted/it-accepted.json"), JSON.stringify(input), { mode: 0o600 });
      await controller("pr", { IT_GITHUB_TOKEN: process.env.IT_GITHUB_TOKEN, GITHUB_REPOSITORY: repo, IT_GITHUB_BASE: process.env.IT_GITHUB_BASE || ref });
      const pr = JSON.parse(await readFile(join(temporary, "it-pr-result.json"), "utf8"));
      await crm(`${job.runId}/pr-result`, { executionId, status: "SUCCEEDED", url: pr.url });
      reported = true;
      return;
    }
    if (input.provider !== "openai") throw new Error("На этом сервере подключён только Codex");
    await mkdir(join(temporary, "it-input"));
    await writeFile(join(temporary, "it-input/it-input.json"), JSON.stringify(input), { mode: 0o600 });
    await controller("prepare");
    const source = join(temporary, "it-source");
    await run(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], source, safeEnv(env.HOME, temporary), 180_000);
    // Прогреваем Prisma на исходной согласованной версии до любых изменений модели.
    await run([process.execPath, join(source, "apps/api/node_modules/prisma/build/index.js"), "generate", "--schema", join(source, "apps/api/prisma/schema.prisma")], source, { ...safeEnv(env.HOME, temporary), DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/it_test" }, 180_000);
    // Зависимости устанавливает доверенный процесс до запуска модели, без package scripts.
    for (const relative of ["node_modules", "apps/api/node_modules", "apps/web/node_modules", "packages/shared/node_modules"]) {
      try { await cp(join(source, relative), join(temporary, "it-dependencies", relative), { recursive: true, verbatimSymlinks: true }); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    let outcome = "success";
    try { await run(["sudo", "-n", helper, "codex", temporary], root, safeEnv(process.env.HOME, temporary), 22 * 60_000); }
    catch { outcome = "failure"; }
    await controller("collect", { IT_CODEX_OUTCOME: outcome });
    await mkdir(join(temporary, "it-generated"));
    await copyFile(join(temporary, "it-generated.json"), join(temporary, "it-generated/it-generated.json"));
    // Проверки запускаются без авторизации Codex и без токена CRM.
    await rm(source, { recursive: true, force: true });
    await clone(checkout, input.baseCommit, temporary);
    await run(["sudo", "-n", helper, "check", temporary], root, safeEnv(process.env.HOME, temporary), 14 * 60_000);
    result = JSON.parse(await readFile(join(temporary, "it-checked.json"), "utf8"));
  } catch (error) {
    result.summary = `Выполнение не завершено: ${String(error.message).slice(0, 1000)}`;
  } finally {
    try {
      if (!reported) {
        if (review) await crm(`${job.runId}/pr-result`, { executionId, status: "FAILED" });
        else await crm(`${job.runId}/result`, { executionId, ...result });
      }
    } catch { console.error(JSON.stringify({ event: "itWorkerReportFailed", runId: job.runId })); }
    // Удаляем только собственный каталог mkdtemp.
    if (temporary.startsWith(join(tmpdir(), "tiocrm-it-"))) await rm(temporary, { recursive: true, force: true });
  }
}

async function main() {
  let loggedIn = await authenticated();
  const heartbeat = async () => { try { await crm("heartbeat", { authenticated: loggedIn }); } catch { console.error(JSON.stringify({ event: "itWorkerHeartbeatFailed" })); } };
  const timer = setInterval(heartbeat, 30_000);
  try {
    do {
      loggedIn = await authenticated();
      await heartbeat();
      if (loggedIn) {
        try { const job = await crm("next"); if (job) await execute(job); }
        catch { console.error(JSON.stringify({ event: "itWorkerJobFailed" })); }
      }
      if (process.argv.includes("--once")) break;
      await new Promise(resolvePromise => setTimeout(resolvePromise, 15_000));
    } while (true);
  } finally { clearInterval(timer); }
}
await main();
