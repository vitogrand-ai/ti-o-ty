"""Read-only inspection. Run inside the live Incus container as root.

PowerShell: Get-Content -Raw -Encoding utf8 deploy/inspect-runtime.py |
  ssh viva-home sudo -n incus exec tio -- python3 -

Does not print tokens, message text, contacts, or database connection strings.
Does not send messages or change provider settings.
"""

import json
import os
import pathlib
import subprocess
import urllib.parse


def command(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=15)
    return result.stdout.strip()


pid = command(["systemctl", "show", "tiocrm-api", "-p", "MainPID", "--value"])
if not pid.isdigit() or pid == "0":
    raise SystemExit("tiocrm-api is not running")
runtime = dict(
    item.split("=", 1)
    for item in pathlib.Path(f"/proc/{pid}/environ").read_text().split("\0")
    if "=" in item
)
print(json.dumps({"runtimeConfigured": {
    key: bool(runtime.get(key)) for key in [
        "WAZZUP_API_KEY", "WAZZUP_CHANNEL_ID", "WAZZUP_TG_CHANNEL_ID",
        "WAZZUP_MAX_CHANNEL_ID", "TELEGRAM_BOT_TOKEN", "TELEGRAM_PROXY",
        "MAX_BOT_TOKEN", "VK_GROUP_TOKEN", "MAIL_USER", "AVITO_CLIENT_ID",
    ]
}}, ensure_ascii=True), flush=True)
for key in ["PUBLIC_API_URL", "TELEGRAM_PROXY", "TELEGRAM_API_BASE"]:
    value = urllib.parse.urlsplit(runtime.get(key, ""))
    print(json.dumps({"endpoint": key, "scheme": value.scheme, "host": value.hostname, "port": value.port}))

code = r"""
import {prisma} from './src/db.ts';
import {issueToken} from './src/auth.ts';
import {readCareSettings} from './src/lib/customerCare.ts';
try {
 const user=await prisma.user.findFirstOrThrow({where:{active:true,role:{in:['ADMIN','DIRECTOR']}},select:{id:true,name:true,email:true,role:true}});
 const token=await issueToken(user);
 const headers={Authorization:'Bearer '+token};
 const response=await fetch('http://127.0.0.1:3002/api/inbox/channels',{headers,signal:AbortSignal.timeout(10000)});
 const data=await response.json();
 console.log(JSON.stringify({channelsHttp:response.status,channels:data}));
 const care=await readCareSettings();
 console.log(JSON.stringify({customerCare:{enabled:care.enabled,sendEnabled:care.sendEnabled}}));
 for(const channel of ['TELEGRAM','WHATSAPP','MAX','VK','EMAIL','AVITO','INSTAGRAM']) {
  const rows=await prisma.message.groupBy({by:['direction','deliveryState'],where:{conversation:{channel},createdAt:{gte:new Date(Date.now()-7*86400000)}},_count:true,_max:{createdAt:true}});
  console.log(JSON.stringify({recentMessages:channel,days:7,summary:rows}));
 }
 const telegram=await prisma.conversation.findMany({where:{channel:'TELEGRAM'},select:{externalId:true,tgBusinessConnId:true,messages:{where:{direction:'OUT',deliveryState:'FAILED',createdAt:{gte:new Date(Date.now()-7*86400000)}},select:{createdAt:true}}}});
 const routes={wazzup:{conversations:0,failed7d:0},businessBot:{conversations:0,failed7d:0},bot:{conversations:0,failed7d:0}};
 for(const c of telegram){const k=c.externalId.startsWith('wz:')?'wazzup':c.tgBusinessConnId?'businessBot':'bot';routes[k].conversations++;routes[k].failed7d+=c.messages.length;}
 console.log(JSON.stringify({telegramRoutes:routes}));
 if(process.env.WAZZUP_API_KEY) {
  for(const path of ['channels','webhooks']) {
   try {
    const r=await fetch('https://api.wazzup24.com/v3/'+path,{headers:{Authorization:'Bearer '+process.env.WAZZUP_API_KEY},signal:AbortSignal.timeout(15000)});
    if(!r.ok){console.log(JSON.stringify({provider:path,http:r.status}));continue;}
    const d=await r.json();
    if(path==='channels') console.log(JSON.stringify({provider:path,channels:d.map(c=>({transport:c.transport,state:c.state,channelSuffix:c.channelId.slice(-6),selectedWhatsApp:c.channelId===process.env.WAZZUP_CHANNEL_ID,selectedTelegram:c.channelId===process.env.WAZZUP_TG_CHANNEL_ID,selectedMax:c.channelId===process.env.WAZZUP_MAX_CHANNEL_ID}))}));
    else {
     const u=new URL(d.webhooksUri);
     console.log(JSON.stringify({provider:path,host:u.hostname,path:u.pathname,secretMatchesRuntime:u.searchParams.get('secret')===process.env.INBOX_WEBHOOK_SECRET,subscriptions:d.subscriptions}));
    }
   } catch {console.log(JSON.stringify({provider:path,error:'request_failed'}));}
  }
 }
} finally {await prisma.$disconnect();}
"""
result = subprocess.run(
    ["/usr/local/bin/bun", "--eval", code],
    cwd="/opt/tiocrm/apps/api",
    env=dict(os.environ, **runtime),
    capture_output=True,
    text=True,
    timeout=75,
)
if result.returncode:
    print(json.dumps({"inspectionError": "runtime_query_failed", "exitCode": result.returncode}))
    raise SystemExit(result.returncode)
print(result.stdout, end="")
