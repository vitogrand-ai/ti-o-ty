"""Установка подготовленного архива. Только для сервера viva-home.

Сначала prepare, затем activate. Резервные копии доступны только root.
После запуска работников старую базу автоматически не восстанавливает.
"""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.parse

phase, revision, bundle = sys.argv[1:4]
assert phase in ('prepare', 'activate')
assert len(revision) == 40 and all(c in '0123456789abcdef' for c in revision)
assert os.geteuid() == 0
os.umask(0o077)
os.environ['PATH'] = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
live = Path('/opt/tiocrm')
next_app = Path('/opt/tiocrm-next-' + revision[:12])
previous = Path('/opt/tiocrm-before-' + revision[:12])
backup = Path('/var/backups/tiocrm/release-' + revision[:12])
env = dict(os.environ)
for line in Path('/etc/tiocrm/api.env').read_text().splitlines():
    if line.strip() and not line.startswith('#') and '=' in line:
        key, value = line.split('=', 1)
        env[key] = value.strip().strip('"').strip("'")
endpoint = urllib.parse.urlsplit(env['DATABASE_URL'])
assert endpoint.hostname in ('localhost', '127.0.0.1') and endpoint.path == '/tiocrm'
secrets = [env.get('JWT_SECRET', ''), endpoint.password or '']

def run(args, **kwargs):
    result = subprocess.run(args, capture_output=True, **kwargs)
    if result.returncode:
        message = (result.stderr + result.stdout).decode(errors='replace')
        for secret in secrets:
            if secret:
                message = message.replace(secret, '<скрыто>')
        raise RuntimeError(message[-2200:])
    return result.stdout

def sql(database, query):
    return run(['/usr/sbin/runuser', '-u', 'postgres', '--', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-d', database], input=query.encode()).decode().strip()

def counts(database):
    return {table: int(sql(database, f'SELECT count(*) FROM "{table}"')) for table in ['Deal', 'Client', 'Payment', 'User', 'DealAttachment', 'ClientAttachment']}

def bun(app, args):
    return run(['/usr/sbin/runuser', '-u', 'tiocrm', '--', '/usr/local/bin/bun', *args], cwd=app/'apps/api', env=env)

def save(state):
    (backup/'state.json').write_text(json.dumps(state, indent=2))

if phase == 'prepare':
    assert live.is_dir() and not next_app.exists() and not backup.exists() and not previous.exists()
    assert hashlib.sha256((live/'bun.lock').read_bytes().replace(b'\r\n', b'\n')).hexdigest() == '3ef0eac7c288938030003cda88a29fd3b1baa12853098d2832cc438270953bbb'
    backup.mkdir(parents=True, mode=0o700)
    next_app.mkdir(mode=0o755)
    with tarfile.open(bundle) as archive:
        assert all(m.name.startswith('app/') and '..' not in Path(m.name).parts and not m.issym() and not m.islnk() for m in archive.getmembers())
        archive.extractall(next_app, filter='data')
    extracted = next_app/'app'
    for item in extracted.iterdir():
        shutil.move(str(item), str(next_app/item.name))
    extracted.rmdir()
    manifest = json.loads((next_app/'release-manifest.json').read_text())
    assert manifest['commit'] == revision
    for name, digest in manifest['files'].items():
        assert hashlib.sha256((next_app/name).read_bytes()).hexdigest() == digest, name
    # Git хранит LF; прежняя установка содержит тот же файл с CRLF.
    assert (next_app/'bun.lock').read_bytes().replace(b'\r\n', b'\n') == (live/'bun.lock').read_bytes().replace(b'\r\n', b'\n')
    for relative in ['node_modules', 'apps/api/node_modules', 'packages/shared/node_modules']:
        source = live/relative
        if source.is_dir():
            shutil.copytree(source, next_app/relative, symlinks=True, dirs_exist_ok=True)
    for item in next_app.rglob('*'):
        if item.is_symlink():
            assert item.resolve().is_relative_to(next_app), str(item)
    run(['chown', '-R', 'tiocrm:tiocrm', str(next_app)])
    # Промежуточные каталоги tar создаются с root umask 077.
    # nginx должен читать только опубликованный интерфейс.
    for directory in [next_app, next_app/'apps', next_app/'apps/web', next_app/'apps/web/dist']:
        directory.chmod(0o755)
    for item in (next_app/'apps/web/dist').rglob('*'):
        item.chmod(0o755 if item.is_dir() else 0o644)
    run(['/usr/sbin/runuser', '-u', 'www-data', '--', 'test', '-r', str(next_app/'apps/web/dist/index.html')])
    bun(next_app, ['node_modules/prisma/build/index.js', 'generate', '--schema', 'prisma/schema.prisma'])
    state = {'phase': 'prepared', 'commit': revision, 'bundle_sha256': hashlib.sha256(Path(bundle).read_bytes()).hexdigest(), 'next': str(next_app), 'previous': str(previous)}
    save(state)
    print(json.dumps(state), flush=True)
    sys.exit(0)

state = json.loads((backup/'state.json').read_text())
assert state['phase'] == 'prepared' and next_app.is_dir() and not previous.exists()
state['maintenance_start_utc'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
run(['systemctl', 'stop', 'tiocrm-api'])
started = False
swapped = False
verification_db = 'tiocrm_release_check_' + revision[:12]
try:
    state['before_counts'] = counts('tiocrm')
    dump = run(['/usr/sbin/runuser', '-u', 'postgres', '--', 'pg_dump', '-Fc', '-d', 'tiocrm'])
    (backup/'database.dump').write_bytes(dump)
    with tarfile.open(backup/'application-and-files.tar.gz', 'w:gz') as archive:
        def include(info):
            return None if 'node_modules' in Path(info.name).parts or '.git' in Path(info.name).parts else info
        archive.add(live, arcname='tiocrm', filter=include)
    shutil.copy2('/etc/tiocrm/api.env', backup/'api.env')
    nginx = Path('/etc/nginx/sites-enabled/tiocrm').resolve()
    shutil.copy2(nginx, backup/'nginx.conf')
    (backup/'systemd-unit.txt').write_bytes(run(['systemctl', 'cat', 'tiocrm-api']))
    run(['/usr/sbin/runuser', '-u', 'postgres', '--', 'createdb', verification_db])
    run(['/usr/sbin/runuser', '-u', 'postgres', '--', 'pg_restore', '--exit-on-error', '--no-owner', '-d', verification_db], input=dump)
    assert counts(verification_db) == state['before_counts']
    run(['/usr/sbin/runuser', '-u', 'postgres', '--', 'dropdb', verification_db])
    for relative in ['apps/api/uploads', 'apps/api/resources']:
        if (live/relative).is_dir():
            shutil.copytree(live/relative, next_app/relative, dirs_exist_ok=True)
    run(['chown', '-R', 'tiocrm:tiocrm', str(next_app/'apps/api')])
    state['backup_verified'] = True
    state['backup_hashes'] = {name: hashlib.sha256((backup/name).read_bytes()).hexdigest() for name in ['database.dump', 'application-and-files.tar.gz', 'api.env', 'nginx.conf', 'systemd-unit.txt']}
    state['phase'] = 'backed-up'
    save(state)
    bun(next_app, ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'])
    assert counts('tiocrm') == state['before_counts']
    bun(next_app, [str(next_app/'deploy/configure-care-release.ts')])
    state['api_checks'] = bun(next_app, [str(next_app/'deploy/verify-release.ts')]).decode().strip()
    live.rename(previous)
    next_app.rename(live)
    swapped = True
    config = nginx.read_text()
    import re
    changed, count = re.subn(r'client_max_body_size\s+\S+;', 'client_max_body_size 110m;', config)
    assert count == 1, 'Проверьте лимит nginx вручную'
    nginx.write_text(changed)
    run(['nginx', '-t'])
    run(['systemctl', 'reload', 'nginx'])
    state['phase'] = 'validated-before-workers'
    save(state)
    # С этой точки возможны реальные входящие события. Старую базу автоматически не восстанавливаем.
    started = True
    run(['systemctl', 'start', 'tiocrm-api'])
    for attempt in range(20):
        try:
            run(['curl', '-fsS', 'http://127.0.0.1:3002/health/ready'])
            break
        except RuntimeError:
            time.sleep(1)
    else:
        raise RuntimeError('Рабочий API не прошёл проверку готовности')
    state['phase'] = 'active'
    state['maintenance_end_utc'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    state['care_send_enabled'] = env.get('RELEASE_CARE_SEND') == 'true'
    save(state)
    print(json.dumps({'phase': state['phase'], 'commit': revision, 'backup': str(backup), 'counts': state['before_counts'], 'careSendEnabled': state['care_send_enabled']}), flush=True)
except Exception:
    state['phase'] = 'failed-after-start' if started else 'failed-before-start'
    save(state)
    if not started:
        if swapped:
            live.rename(next_app)
            previous.rename(live)
        if (backup/'nginx.conf').exists():
            shutil.copy2(backup/'nginx.conf', Path('/etc/nginx/sites-enabled/tiocrm').resolve())
            run(['nginx', '-t'])
            run(['systemctl', 'reload', 'nginx'])
        # Миграции только добавляют поля и таблицы. До запуска новой версии старые записи не менялись.
        # Сохраняем новую схему; не уничтожаем базу при ошибке проверки.
        run(['systemctl', 'start', 'tiocrm-api'])
    raise
