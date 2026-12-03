/** Доверенный кеш исходников. Код модели не получает доступ к этому каталогу. */
import { createHash } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function loadItSource(checkout, commit, {
  repo, home, env, run,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error("Некорректная версия исходного кода");
  }
  const cache = join(home, "repository-cache", createHash("sha256").update(repo).digest("hex"));
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const git = (args, cwd = cache, timeout = 20_000) => run([
    "git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
    "-c", "credential.helper=", "-c", "http.version=HTTP/1.1",
    "-c", "http.lowSpeedLimit=1024", "-c", "http.lowSpeedTime=15",
    "-c", "gc.auto=0", ...args,
  ], cwd, env, timeout);
  await git(["init", "--bare", cache]);
  await git(["config", "remote.origin.url", `https://github.com/${repo}.git`]);
  const hasCommit = async () => {
    try { await git(["cat-file", "-e", `${commit}^{commit}`]); return true; }
    catch { return false; }
  };
  if (!await hasCommit()) {
    let last;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // Получаем согласованный commit напрямую. Переключение основной ветки не влияет на задание.
        await git(["fetch", "--no-tags", "--depth", "1", "origin", commit], cache, 60_000);
        if (!await hasCommit()) throw new Error("GitHub не вернул согласованную версию");
        await git(["update-ref", `refs/it-commits/${commit}`, commit]);
        last = null;
        break;
      } catch (error) {
        last = error;
        console.error(JSON.stringify({ event: "itSourceFetchRetry", attempt, attempts: 3 }));
        if (attempt < 3) await pause(attempt * 1000);
      }
    }
    if (last) throw new Error(`Не удалось загрузить исходный код из GitHub после 3 попыток. Повторите запуск после восстановления связи. ${String(last.message).slice(0, 700)}`);
  }
  await mkdir(checkout, { recursive: true });
  if ((await readdir(checkout)).length) throw new Error("Каталог исходной копии не пуст");
  await git(["init", checkout]);
  await writeFile(join(checkout, ".git/objects/info/alternates"), join(cache, "objects") + "\n");
  await git(["config", "remote.origin.url", `https://github.com/${repo}.git`], checkout);
  await git(["checkout", "--detach", commit], checkout);
  console.log(JSON.stringify({ event: "itSourceReady", commit, source: "local-cache" }));
}
