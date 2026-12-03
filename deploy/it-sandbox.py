#!/usr/bin/python3
"""Фиксированный привилегированный вход в изолированное выполнение IT-заявки."""
from pathlib import Path
import json,os,pwd,stat,subprocess,sys,tempfile,shutil,uuid

assert os.geteuid()==0
os.umask(0o077)
WORKER='tiocrm-it-worker'
CODE='tiocrm-it'
CHECK='tiocrm-it-check'
CODEX='/var/lib/tiocrm-it/.bun/bin/codex'
TRUSTED=Path('/opt/tiocrm-it')
mode=sys.argv[1]
assert mode in ('login-status','codex','check','probe')
worker=pwd.getpwnam(WORKER)
assert os.environ.get('SUDO_USER')==WORKER
if mode=='login-status':
    assert len(sys.argv)==2
    result=subprocess.run(['/usr/sbin/runuser','-u',CODE,'--','env','HOME=/var/lib/tiocrm-it','PATH=/var/lib/tiocrm-it/.bun/bin:/usr/local/bin:/usr/bin:/bin',CODEX,'login','status'])
    sys.exit(result.returncode)
assert len(sys.argv)==3
job=Path(sys.argv[2])
assert job.is_absolute() and job==job.resolve() and job.parent==Path('/tmp') and job.name.startswith('tiocrm-it-')
assert job.is_dir() and job.stat().st_uid==worker.pw_uid and not job.is_symlink()
account=pwd.getpwnam(CODE if mode=='codex' else CHECK)

def copy_tree(source,target):
    # Не разыменовываем ссылки, созданные изменённым кодом.
    assert not source.is_symlink() and source.is_dir()
    shutil.copytree(source,target,symlinks=True,ignore=shutil.ignore_patterns('it-control',*(['it-dependencies'] if mode=='codex' else [])))
    for folder,dirs,files in os.walk(target,followlinks=False):
        os.chown(folder,account.pw_uid,account.pw_gid)
        for name in dirs+files: os.chown(Path(folder)/name,account.pw_uid,account.pw_gid,follow_symlinks=False)

def regular(path,limit=2_000_000):
    assert path.is_file() and not path.is_symlink() and path.stat().st_size<=limit
    with open(path,'rb',opener=lambda p,f:os.open(p,f|os.O_NOFOLLOW)) as stream:return stream.read()

# /tmp в Incus — tmpfs. Копии зависимостей не должны занимать память контейнера.
with tempfile.TemporaryDirectory(prefix='tiocrm-sandbox-',dir='/var/tmp') as temporary:
    box=Path(temporary)
    box.chmod(0o755)
    scratch=box/'scratch'
    scratch.mkdir(mode=0o1777)
    scratch.chmod(0o1777)
    work=box/'work'
    copy_tree(job,work)
    root=box/'root'
    root.mkdir(mode=0o755)
    for name in ['usr','etc','proc','dev','tmp','work','tools','var/lib/tiocrm-it']:(root/name).mkdir(parents=True,exist_ok=True)
    (root/'tools/node').symlink_to('/usr/local/bin/bun')
    bun=Path('/usr/local/bin/bun').resolve()
    (root/bun.relative_to('/')).parent.mkdir(parents=True,exist_ok=True)
    # Ubuntu использует объединённый /usr.
    for name in ['bin','sbin','lib','lib64']:
        target=Path('/')/name
        if target.is_symlink():(root/name).symlink_to(os.readlink(target))
        elif target.exists():(root/name).mkdir()
    (root/'trusted').mkdir(mode=0o755)
    for folder,dirs,files in os.walk(root,followlinks=False):Path(folder).chmod(0o755)
    (root/'tmp').chmod(0o1777)
    home='/var/lib/tiocrm-it' if mode=='codex' else '/work/it-home'
    common=['systemd-run','--quiet','--wait','--pipe','--collect','--unit=tiocrm-it-sandbox-'+uuid.uuid4().hex[:12],
      '--property=User='+account.pw_name,'--property=Group='+str(account.pw_gid),'--property=RootDirectory='+str(root),
      '--property=BindReadOnlyPaths=/usr /etc/resolv.conf /etc/ssl/certs /etc/nsswitch.conf /etc/hosts '+str(TRUSTED/'.github/scripts')+':/trusted',
      '--property=BindPaths='+str(work)+':/work '+str(scratch)+':/tmp',
      '--property=MountAPIVFS=yes','--property=PrivateDevices=yes','--property=ProtectProc=invisible',
      '--property=NoNewPrivileges=yes','--property=ProtectSystem=strict','--property=ReadWritePaths=/work /tmp',
      '--property=RuntimeMaxSec=1260','--property=KillMode=control-group','--property=UMask=0077',
      '--working-directory=/work/checkout','--setenv=PATH=/tools:/var/lib/tiocrm-it/.bun/bin:/usr/local/bin:/usr/bin:/bin',
      '--setenv=HOME='+home,'--setenv=TMPDIR=/tmp','--setenv=CI=1','--setenv=GIT_CONFIG_NOSYSTEM=1',
      '--setenv=RUNNER_TEMP=/work','--setenv=IT_SANITIZE_CHECKOUT=1','--setenv=IT_SUBSCRIPTION_CHECKOUT=/work/checkout']
    if str(bun)!='/usr/local/bin/bun':common+=['--property=BindReadOnlyPaths='+str(bun)]
    if mode=='codex':
        common+=['--property=BindPaths=/var/lib/tiocrm-it','--property=ReadWritePaths=/var/lib/tiocrm-it',
          '--setenv=HTTPS_PROXY=http://127.0.0.1:8888','--setenv=HTTP_PROXY=http://127.0.0.1:8888','--setenv=NO_PROXY=127.0.0.1,localhost']
        source=work/'it-source'
        config=json.loads(regular(work/'it-input/it-input.json',40_000_000))
        model=config.get('model','')
        assert isinstance(model,str) and len(model)<100 and all(c.isalnum() or c in '._/-' for c in model)
        args=[CODEX,'exec','--ephemeral','--sandbox','workspace-write','-c','approval_policy="never"','-c','sandbox_workspace_write.network_access=false','--cd','/work/it-source','--output-last-message','/work/it-summary.txt']
        if model:args+=['--model',model]
        for index,image in enumerate(config.get('images',[])):
            assert index<5
            extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[image['mime']]
            args+=['--image',f'/work/it-images/{index}.{extension}']
        args+=['-']
        result=subprocess.run(common+args,input=regular(work/'it-prompt.txt',100_000),capture_output=True)
        # Возвращаем код и отчёт, не авторизацию и не конфигурацию среды.
        original=job/'it-source'
        metadata=job/'trusted-git'
        assert not source.is_symlink() and stat.S_ISDIR(source.lstat().st_mode) and source.resolve()==source
        source_fd=os.open(source,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        shutil.move(original/'.git',metadata)
        shutil.rmtree(original)
        try:shutil.copytree(Path('/proc/self/fd')/str(source_fd),original,symlinks=True,ignore=shutil.ignore_patterns('.git'))
        finally:os.close(source_fd)
        shutil.move(metadata,original/'.git')
        for folder,dirs,files in os.walk(original,followlinks=False):
            os.chown(folder,worker.pw_uid,worker.pw_gid)
            for name in dirs+files:os.chown(Path(folder)/name,worker.pw_uid,worker.pw_gid,follow_symlinks=False)
        if (work/'it-summary.txt').exists():
            summary=job/'it-summary.txt';summary.write_bytes(regular(work/'it-summary.txt',100_000));os.chown(summary,worker.pw_uid,worker.pw_gid)
    elif mode=='check':
        network='NetworkNamespacePath=/run/netns/itbox' if Path('/run/netns/itbox').exists() else 'PrivateNetwork=yes'
        result=subprocess.run(common+['--property='+network,'--setenv=IT_OFFLINE_CHECK=1','/usr/local/bin/bun','/trusted/it-codex-control.mjs','check'],capture_output=True)
        report=job/'it-checked.json'
        report.write_bytes(regular(work/'it-checked.json'))
        os.chown(report,worker.pw_uid,worker.pw_gid)
    else:
        network='NetworkNamespacePath=/run/netns/itbox' if Path('/run/netns/itbox').exists() else 'PrivateNetwork=yes'
        result=subprocess.run(common+['--property='+network,'/usr/local/bin/bun','-e',"const fs=require('fs');fs.writeFileSync('/tmp/probe-write','ok');fs.writeFileSync('/work/checkout/probe-write','ok');for(const p of ['/etc/tiocrm/api.env','/var/lib/tiocrm-it/.codex/auth.json','/opt/tiocrm/apps/api/.env']){if(fs.existsSync(p))throw Error('Isolation failed: '+p)};if(process.env.IT_WORKER_TOKEN||process.env.IT_GITHUB_TOKEN)throw Error('Token leaked');try{fs.writeFileSync('/trusted/forbidden','x');throw Error('Controller writable')}catch(e){if(!['EROFS','EACCES'].includes(e.code))throw e;}for(const port of [3002,5432,8888]){let connected=false;try{const s=await Bun.connect({hostname:'127.0.0.1',port,socket:{data(){},open(s){connected=true;s.end()},error(){}}});}catch{}if(connected)throw Error('Production network reachable')}console.log('SANDBOX_ISOLATION_OK')"],capture_output=True)
        sys.stdout.buffer.write(result.stdout)
    if result.returncode:
        print('Изолированное выполнение завершилось ошибкой',file=sys.stderr)
        sys.stderr.buffer.write(result.stderr[-2000:])
    sys.exit(result.returncode)
