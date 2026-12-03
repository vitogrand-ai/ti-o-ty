import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedSource } from "./it-codex-policy.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("в копию исполнителя попадают код, общие пакеты и справка", () => {
  for (const path of ["apps/web/src/pages/ClientsPage.tsx", "apps/api/src/routes/clients.ts", "packages/shared/src/index.ts", "package.json", "bun.lock", "docs/help/tehnik.md", "apps/api/prisma/migrations/20261119120000_it_tickets/migration.sql"]) assert.equal(allowedSource(path), true, path);
});
test("секреты, данные и настройки инструментов исключены", () => {
  for (const path of [".env", "apps/api/.env", "apps/api/production.env", "apps/api/credentials.json", "apps/api/secrets.yaml", "apps/api/service-account.json", "apps/api/key.pem", "apps/api/local.db", "apps/api/backup.sql", "data/clients.json", "apps/api/data/clients.json", "apps/api/uploads/photo.png", "apps/web/node_modules/package/index.js", ".github/workflows/deploy.yml", ".codex/config.toml", "apps/api/.agents/instructions.md", "apps/../secret.ts", "apps\\api\\file.ts"]) assert.equal(allowedSource(path), false, path);
});

test("реальная подготовка и сборка изменений исключают даже отслеживаемые секреты", () => {
  const previewRoot = resolve(".preview");
  mkdirSync(previewRoot, { recursive: true });
  const scratch = mkdtempSync(join(previewRoot, "it-runner-policy-"));
  const repo = join(scratch, "repo");
  const temp = join(scratch, "runner");
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(temp, "it-input"), { recursive: true });
  mkdirSync(join(temp, "it-home"), { recursive: true });
  const fixture = (path, value) => { const target = join(repo, path); mkdirSync(resolve(target, ".."), { recursive: true }); writeFileSync(target, value); };
  const exec = (args, cwd, extraEnv = {}) => {
    const result = spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8", timeout: 15000, env: { ...process.env, HOME: join(temp, "it-home"), RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, "output"), ...extraEnv } });
    assert.equal(result.status, 0, String(result.stderr || result.error || result.stdout));
  };
  try {
    fixture("package.json", '{"name":"synthetic-test","private":true}');
    fixture("apps/web/src/example.ts", "export const value = 1;\n");
    fixture("apps/api/.env", "SYNTHETIC_MARKER=excluded\n");
    fixture("apps/api/production.env", "SYNTHETIC_MARKER=excluded\n");
    fixture("apps/api/uploads/screen.png", "SYNTHETIC_MARKER");
    fixture(".codex/config.toml", "SYNTHETIC_MARKER");
    exec(["git", "init"], repo);
    exec(["git", "add", "-f", "."], repo);
    writeFileSync(join(temp, "it-input", "it-input.json"), JSON.stringify({ task: "Исправь значение", snapshot: {}, images: [] }));
    const control = fileURLToPath(new URL("./it-codex-control.mjs", import.meta.url));
    exec([process.execPath, control, "prepare"], repo, { IT_SANITIZE_CHECKOUT: "1", GITHUB_ACTIONS: "true", GITHUB_WORKSPACE: repo });
    const source = join(temp, "it-source");
    assert.equal(existsSync(join(source, "apps/api/.env")), false);
    assert.equal(existsSync(join(source, "apps/api/production.env")), false);
    assert.equal(existsSync(join(source, "apps/api/uploads/screen.png")), false);
    assert.equal(existsSync(join(source, ".codex/config.toml")), false);
    assert.equal(existsSync(join(repo, ".git")), false);
    assert.equal(existsSync(join(repo, "apps/api/.env")), false);
    assert.equal(existsSync(join(temp, "it-control/it-codex-control.mjs")), true);
    writeFileSync(join(source, "apps/web/src/example.ts"), "export const value = 2;\n");
    mkdirSync(join(source, "node_modules/noise"), { recursive: true });
    writeFileSync(join(source, "node_modules/noise/index.js"), "SYNTHETIC_MARKER");
    writeFileSync(join(temp, "it-summary.txt"), "Значение исправлено.");
    exec([process.execPath, control, "collect"], repo, { IT_CODEX_OUTCOME: "success" });
    const result = JSON.parse(readFileSync(join(temp, "it-generated.json"), "utf8"));
    assert.equal(result.status, "SUCCEEDED", result.summary);
    assert.match(result.patch, /value = 2/);
    assert.doesNotMatch(result.patch, /SYNTHETIC_MARKER|node_modules/);
  } finally {
    const target = resolve(scratch);
    if (!target.startsWith(`${previewRoot}${sep}`)) throw new Error("Тестовый каталог вышел за пределы .preview");
    rmSync(target, { recursive: true, force: true });
  }
});
