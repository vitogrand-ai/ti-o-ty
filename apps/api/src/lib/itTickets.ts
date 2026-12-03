import { timingSafeEqual } from "node:crypto";
import { IT_MAX_IMAGE_BYTES } from "@crmbase/shared";

export const IT_RUN_TIMEOUT_MS = 45 * 60 * 1000;

export function workerAuthorized(
  header: string | undefined,
  secret: string | undefined,
): boolean {
  if (!secret || secret.length < 32 || !header?.startsWith("Bearer "))
    return false;
  const actual = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function imageMime(data: Uint8Array): string | null {
  if (data.length === 0 || data.length > IT_MAX_IMAGE_BYTES) return null;
  if (
    data.length >= 8 &&
    Buffer.from(data.subarray(0, 8)).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    )
  )
    return "image/png";
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255)
    return "image/jpeg";
  if (
    data.length >= 12 &&
    Buffer.from(data.subarray(0, 4)).toString() === "RIFF" &&
    Buffer.from(data.subarray(8, 12)).toString() === "WEBP"
  )
    return "image/webp";
  return null;
}

export function itGithubConfig() {
  const repo = process.env.IT_GITHUB_REPOSITORY ?? "";
  const token = process.env.IT_GITHUB_TOKEN ?? "";
  const ref = process.env.IT_GITHUB_REF || "main";
  const mode = process.env.IT_EXECUTOR === "github" ? "github" : "subscription";
  const enabled =
    process.env.DEMO_MODE !== "1" &&
    /^[\w.-]+\/[\w.-]+$/.test(repo) &&
    (mode === "subscription" || !!token) &&
    (process.env.IT_WORKER_TOKEN?.length ?? 0) >= 32;
  return { repo, token, ref, enabled, mode };
}

/** Никакие адреса или имена workflow из пользовательской заявки сюда не попадают. */
export async function itGithubRequest(path: string, body?: unknown) {
  const cfg = itGithubConfig();
  if (!cfg.enabled) throw new Error("Исполнитель Codex не настроен");
  const response = await fetch(
    `https://api.github.com/repos/${cfg.repo}/${path}`,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    },
  );
  if (!response.ok)
    throw new Error(`GitHub не принял запрос (${response.status})`);
  return response.status === 204 ? null : response.json();
}

export async function itBaseCommit(): Promise<string> {
  const data = (await itGithubRequest(
    `commits/${encodeURIComponent(itGithubConfig().ref)}`,
  )) as { sha?: string } | null;
  if (!/^[a-f0-9]{40}$/.test(data?.sha ?? ""))
    throw new Error("Не удалось определить версию кода");
  return data!.sha!;
}

export async function dispatchItRun(runId: string) {
  if (itGithubConfig().mode === "subscription") return;
  await itGithubRequest("actions/workflows/it-codex.yml/dispatches", {
    ref: itGithubConfig().ref,
    inputs: { run_id: runId },
  });
}

export async function dispatchItReview(runId: string) {
  if (itGithubConfig().mode === "subscription") return;
  await itGithubRequest("actions/workflows/it-codex-pr.yml/dispatches", {
    ref: itGithubConfig().ref,
    inputs: { run_id: runId },
  });
}
