import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadItSource } from "./it-source.mjs";

const exec = promisify(execFile);
const baseGit = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Synthetic", "-c", "user.email=test@invalid"];

test("повтор загрузки, согласованный commit и работа без GitHub после кеширования", async () => {
  const root = await mkdtemp(join(tmpdir(), "it-source-test-"));
  try {
    const origin = join(root, "origin"); await mkdir(origin);
    const git = args => exec("git", [...baseGit, ...args], { cwd: origin });
    await git(["init"]);
    await writeFile(join(origin, "sample.txt"), "approved\n");
    await git(["add", "."]); await git(["commit", "-m", "Approved"]);
    const commit = (await git(["rev-parse", "HEAD"])).stdout.trim();
    await writeFile(join(origin, "sample.txt"), "newer version\n");
    await git(["commit", "-am", "Newer"]);
    let fetches = 0;
    let offline = false;
    const run = async (args, cwd, env, timeout) => {
      args = [...args];
      if (args.includes("remote.origin.url")) args[args.length - 1] = origin;
      if (args.includes("fetch")) {
        fetches++;
        if (offline || fetches === 1) throw new Error("Synthetic network timeout");
      }
      const result = await exec(args[0], args.slice(1), { cwd, env, timeout });
      return result.stdout;
    };
    const options = { repo: "synthetic/repo", home: join(root, "home"), env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" }, run, pause: async () => {} };
    const first = join(root, "first");
    await loadItSource(first, commit, options);
    assert.equal(fetches, 2);
    assert.equal((await readFile(join(first, "sample.txt"), "utf8")).trim(), "approved");
    offline = true;
    const second = join(root, "second");
    await loadItSource(second, commit, options);
    assert.equal(fetches, 2, "повторная проверка не должна зависеть от сети");
    assert.equal((await readFile(join(second, "sample.txt"), "utf8")).trim(), "approved");
    await assert.rejects(loadItSource(first, commit, options), /не пуст/);
    assert.equal((await readFile(join(first, "sample.txt"), "utf8")).trim(), "approved");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("неверный commit отклоняется до запуска Git", async () => {
  await assert.rejects(loadItSource("unused", "HEAD", {
    repo: "synthetic/repo", run: () => { throw new Error("Git must not run"); },
  }), /Некорректная версия/);
});

test("число сетевых повторов ограничено; причина загрузки попадает в отчёт", async () => {
  const root = await mkdtemp(join(tmpdir(), "it-source-test-"));
  let fetches = 0;
  try {
    await assert.rejects(loadItSource(join(root, "checkout"), "a".repeat(40), {
      repo: "synthetic/repo", home: root, env: process.env, pause: async () => {},
      run: async args => {
        if (args.includes("cat-file")) throw new Error("missing");
        if (args.includes("fetch")) { fetches++; throw new Error("Synthetic timeout"); }
      },
    }), /GitHub после 3 попыток/);
    assert.equal(fetches, 3);
  } finally { await rm(root, { recursive: true, force: true }); }
});
