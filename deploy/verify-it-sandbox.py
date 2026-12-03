#!/usr/bin/python3
"""Проверка изоляции; --model дополнительно проверяет команды и правку через Codex."""
from pathlib import Path
import json, os, pwd, shutil, subprocess, sys, tempfile

assert os.geteuid() == 0
worker = pwd.getpwnam('tiocrm-it-worker')
job = Path(tempfile.mkdtemp(prefix='tiocrm-it-verify-'))
helper = '/usr/local/sbin/tiocrm-it-sandbox'

def call(args, cwd=None, timeout=60):
    result = subprocess.run(
        ['runuser', '-u', worker.pw_name, '--', *args],
        cwd=cwd, capture_output=True, text=True, timeout=timeout,
    )
    if result.returncode:
        raise RuntimeError(result.stderr[-2000:] or 'Проверка не завершена')
    return result.stdout

try:
    source = job/'it-source'
    source.mkdir()
    (source/'probe.txt').write_text('before\n')
    (job/'checkout').mkdir()
    (job/'it-input').mkdir()
    (job/'it-input/it-input.json').write_text(json.dumps({'model': '', 'images': []}))
    (job/'it-prompt.txt').write_text(
        'Synthetic execution check. Use a shell command to read probe.txt and create '
        'command-ok.txt containing SHELL_OK. Then use apply_patch to change probe.txt '
        'from before to after. Do not inspect other directories or use the network. '
        'Reply exactly CODEX_TOOLS_OK after both operations succeed.\n'
    )
    for folder, dirs, files in os.walk(job):
        os.chown(folder, worker.pw_uid, worker.pw_gid)
        for name in dirs + files:
            os.chown(Path(folder)/name, worker.pw_uid, worker.pw_gid)
    call(['git', 'init'], cwd=source)
    call(['git', 'add', '.'], cwd=source)
    call(['git', '-c', 'user.name=Synthetic', '-c', 'user.email=test@invalid', 'commit', '-m', 'Sandbox check'], cwd=source)
    assert 'SANDBOX_ISOLATION_OK' in call(['sudo', '-n', helper, 'probe', str(job)], cwd=source)
    print('SANDBOX_ISOLATION_OK', flush=True)
    if '--model' in sys.argv:
        call(['sudo', '-n', helper, 'codex', str(job)], cwd=source, timeout=180)
        assert (source/'probe.txt').read_text().strip() == 'after', 'Codex не изменил тестовый файл'
        assert (source/'command-ok.txt').read_text().strip() == 'SHELL_OK', 'Команда Codex не выполнилась'
        assert (job/'it-summary.txt').read_text().strip() == 'CODEX_TOOLS_OK'
        print('CODEX_TOOLS_OK: shell and apply_patch passed', flush=True)
finally:
    assert job.parent == Path('/tmp') and job.name.startswith('tiocrm-it-verify-')
    shutil.rmtree(job)
