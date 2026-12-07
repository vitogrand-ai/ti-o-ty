"""Точечная установка синхронизации. Выполнять только внутри Incus tio.

PAYLOAD и PHASE передаёт локальная обёртка. Сначала prepare, затем activate.
Тесты получают отдельную базу без рабочих ключей мессенджеров.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import urllib.parse

assert os.geteuid() == 0
assert PHASE in ("prepare", "activate")
live = Path("/opt/tiocrm")
release_id = PAYLOAD["id"]
assert re.fullmatch(r"[a-f0-9]{12}", release_id)
stage = Path("/opt/tiocrm-channel-sync-" + release_id)
backup = Path("/var/backups/tiocrm/channel-sync-" + release_id)
allowed = {
    "apps/api/src/connectors/wazzup.ts", "apps/api/src/connectors/telegram.ts",
    "apps/api/src/connectors/max.ts", "apps/api/src/connectors/vk.ts",
    "apps/api/src/connectors/avito.ts", "apps/api/src/lib/inbox.ts",
}
assert set(PAYLOAD["runtime"]) == allowed
assert set(PAYLOAD["files"]) == allowed | {
    "apps/api/src/connectors/max.test.ts",
    "apps/api/src/connectors/sendReceipt.test.ts",
    "apps/api/src/routes/messengerSync.itest.ts",
    "apps/api/src/routes/telegramReply.itest.ts", "apps/api/src/test/db.ts",
}

def run(args, *, env=None, cwd=None, timeout=120):
    result = subprocess.run(args, env=env, cwd=cwd, capture_output=True, timeout=timeout)
    if result.returncode:
        # Вывод рабочих команд может содержать URL базы. Не печатаем его.
        if env and env.get("NODE_ENV") == "test":
            output = (result.stdout + result.stderr).decode(errors="replace")
            output = output.replace(env["DATABASE_URL"], "<test-database>")
            print(output[-12000:], flush=True)
        raise RuntimeError(f"Command failed: {args[0]}, exit {result.returncode}")
    return (result.stdout + result.stderr).decode(errors="replace").strip()

def digest(path):
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()

def check_live():
    for relative in allowed:
        assert digest(live / relative) == PAYLOAD["before"][relative], relative

def runtime_env():
    pid = run(["systemctl", "show", "tiocrm-api", "-p", "MainPID", "--value"])
    assert pid.isdigit() and pid != "0"
    return dict(item.split("=", 1) for item in Path(f"/proc/{pid}/environ").read_text().split("\0") if "=" in item)

if PHASE == "prepare":
    check_live()
    assert not (stage / "validated.json").exists()
    stage.mkdir(mode=0o755, exist_ok=True)
    api = stage / "apps/api"
    api.mkdir(parents=True, exist_ok=True)
    for directory in ("src", "prisma"):
        shutil.copytree(live / "apps/api" / directory, api / directory, dirs_exist_ok=True)
    for name in ("package.json", "tsconfig.json"):
        shutil.copy2(live / "apps/api" / name, api / name)
    if (live / "apps/api/bunfig.toml").exists():
        shutil.copy2(live / "apps/api/bunfig.toml", api / "bunfig.toml")
    shutil.copy2(live / "package.json", stage / "package.json")
    for relative in ("node_modules", "apps/api/node_modules", "packages/shared"):
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.is_symlink():
            target.symlink_to(live / relative, target_is_directory=True)
    for relative, encoded in PAYLOAD["files"].items():
        (stage / relative).parent.mkdir(parents=True, exist_ok=True)
        (stage / relative).write_bytes(base64.b64decode(encoded))

    runtime = runtime_env()
    url = urllib.parse.urlsplit(runtime["DATABASE_URL"])
    assert url.hostname in ("localhost", "127.0.0.1") and url.path == "/tiocrm"
    database = "channel_sync_test_" + release_id
    owner = urllib.parse.unquote(url.username or "")
    assert re.fullmatch(r"[a-zA-Z0-9_]+", owner)
    test_url = urllib.parse.urlunsplit(url._replace(path="/" + database))
    env = dict(os.environ, DATABASE_URL=test_url, NODE_ENV="test", RUN_DB_TESTS="1", JWT_SECRET="synthetic-channel-sync-test-secret-20261207")
    # В тестовой среде отсутствуют рабочие ключи каналов.
    for key in list(env):
        if key.startswith(("WAZZUP_", "TELEGRAM_", "MAX_", "VK_", "AVITO_", "MAIL_")):
            del env[key]
    run(["runuser", "-u", "postgres", "--", "createdb", "-O", owner, database])
    try:
        run(["/usr/local/bin/bun", "node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], env=env, cwd=api)
        tests = run(["/usr/local/bin/bun", "test", "./src/routes/messengerSync.itest.ts", "./src/routes/telegramReply.itest.ts"], env=env, cwd=api)
        print(tests[-2000:], flush=True)
    finally:
        run(["runuser", "-u", "postgres", "--", "dropdb", "--force", database])
    (stage / "validated.json").write_text(json.dumps({"id": release_id, "files": {p: digest(stage / p) for p in allowed}}))
    print(json.dumps({"phase": "validated", "id": release_id, "isolatedDatabaseRemoved": True}), flush=True)
else:
    validated = json.loads((stage / "validated.json").read_text())
    assert validated["id"] == release_id
    check_live()
    for relative in allowed:
        assert digest(stage / relative) == validated["files"][relative]
    assert not backup.exists()
    backup.mkdir(parents=True, mode=0o700)
    for relative in allowed:
        target = backup / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(live / relative, target)
    # Копия базы перед публикацией. Пароли и переписка не попадают в вывод.
    with (backup / "tiocrm.dump").open("wb") as output:
        result = subprocess.run(["runuser", "-u", "postgres", "--", "pg_dump", "-Fc", "tiocrm"], stdout=output, stderr=subprocess.PIPE, timeout=180)
        assert result.returncode == 0
    (backup / "tiocrm.dump").chmod(0o600)
    run(["pg_restore", "--list", str(backup / "tiocrm.dump")])
    try:
        run(["systemctl", "stop", "tiocrm-api"])
        for relative in allowed:
            target = live / relative
            data = (stage / relative).read_bytes()
            # Запись сохраняет владельца и права исходного файла.
            target.write_bytes(data)
        run(["systemctl", "start", "tiocrm-api"])
        healthy = False
        for _ in range(20):
            try:
                result = json.loads(run(["curl", "-fsS", "--max-time", "3", "http://127.0.0.1:3002/health/ready"]))
                if result.get("status") == "ok":
                    healthy = True
                    break
            except Exception:
                time.sleep(1)
        assert healthy, "API readiness failed"
    except Exception:
        # Код можно откатить без восстановления рабочей базы.
        run(["systemctl", "stop", "tiocrm-api"])
        for relative in allowed:
            (live / relative).write_bytes((backup / relative).read_bytes())
        run(["systemctl", "start", "tiocrm-api"])
        raise
    (backup / "installed.json").write_text(json.dumps(validated))
    print(json.dumps({"phase": "installed", "id": release_id, "apiReady": True, "backup": str(backup)}), flush=True)
