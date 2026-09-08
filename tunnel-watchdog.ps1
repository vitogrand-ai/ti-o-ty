# Сторож интернет-ссылки: держит Cloudflare-туннель на localhost:5174.
# Актуальный адрес пишет в «ССЫЛКА.txt» (папка проекта).
#
# Важно: cloudflared умеет «зависать» — туннель внутри остановлен, а процесс
# продолжает жить. Поэтому мало ждать завершения процесса: сторож сам звонит
# по выданному адресу и, если тот молчит три проверки подряд, поднимает заново.
$ErrorActionPreference = "Continue"
$proj = $PSScriptRoot
$linkFile = Join-Path $proj "ССЫЛКА.txt"
$checkEverySec = 30      # как часто проверять связь
$failsToRestart = 3      # столько неудач подряд → перезапуск

# Полный путь к cloudflared: при автозапуске PATH может не содержать его
$cf = "C:\Program Files (x86)\cloudflared\cloudflared.exe"
if (-not (Test-Path $cf)) {
    $found = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
    if ($found) { $cf = $found }
}

Write-Host "Сторож туннеля запущен." -ForegroundColor Cyan
Write-Host "Адрес для входа появится в файле ССЫЛКА.txt (папка проекта)." -ForegroundColor Cyan
Write-Host "Это окно закрывать нельзя — оно держит связь с интернетом." -ForegroundColor Yellow

# Проверка: доходит ли запрос до CRM. Ответы 5xx (502/530 и т.п.) Cloudflare
# отдаёт сам, когда туннель мёртв, — их считаем неудачей.
function Test-Tunnel([string]$url) {
    try {
        $r = Invoke-WebRequest -Uri $url -Method Head -TimeoutSec 20 -UseBasicParsing
        return ([int]$r.StatusCode -lt 500)
    } catch {
        $resp = $_.Exception.Response
        if ($resp -and $resp.StatusCode) { return ([int]$resp.StatusCode -lt 500) }
        return $false
    }
}

while ($true) {
    # Свой лог на каждый запуск: старый может быть ещё занят упавшим процессом
    $log = Join-Path $proj (".tunnel-{0}.log" -f (Get-Date -Format 'HHmmss'))

    # Подчищаем прошлые процессы, чтобы не плодить зомби
    try {
        Get-Process cloudflared -ErrorAction SilentlyContinue |
            Stop-Process -Force -ErrorAction SilentlyContinue
    } catch { }
    Start-Sleep -Seconds 2

    $p = $null
    try {
        # http2 стабильнее quic: у части провайдеров QUIC рвётся каждые пару часов
        $p = Start-Process $cf `
            -ArgumentList 'tunnel', '--url', 'http://localhost:5174', '--protocol', 'http2' `
            -RedirectStandardError $log -NoNewWindow -PassThru
    } catch {
        Write-Host ("Не удалось запустить cloudflared: " + $_.Exception.Message) -ForegroundColor Red
        Start-Sleep -Seconds 10
        continue
    }

    # Ждём, пока Cloudflare выдаст адрес (до 90 секунд)
    $url = $null
    for ($i = 0; $i -lt 90 -and -not $url; $i++) {
        Start-Sleep -Seconds 1
        try {
            $raw = Get-Content -Path $log -Raw -ErrorAction SilentlyContinue
            if ($raw -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $url = $Matches[0] }
        } catch { }
    }

    if (-not $url) {
        Write-Host "Cloudflare не выдал адрес, пробую снова..." -ForegroundColor Red
        try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { }
        Start-Sleep -Seconds 5
        continue
    }

    $stamp = Get-Date -Format 'dd.MM.yyyy HH:mm'
    $text = @"
Ти-О-Ту CRM — ссылка для входа через интернет

    $url

Вход:      admin@example.ru    /  TiO2-8b40a7c6
Менеджер:  manager@example.ru  /  TiO2-604020c5

Обновлено: $stamp
Ссылка меняется при каждом перезапуске туннеля — смотрите этот файл.
"@
    try {
        Set-Content -Path $linkFile -Value $text -Encoding UTF8
        Write-Host "`n[$stamp] Ссылка: $url" -ForegroundColor Green
    } catch {
        Write-Host ("Не смог записать ССЫЛКА.txt: " + $_.Exception.Message) -ForegroundColor Red
        Write-Host "Ссылка: $url" -ForegroundColor Green
    }

    # Следим за связью: процесс жив И адрес отвечает
    $fails = 0
    while ($true) {
        Start-Sleep -Seconds $checkEverySec

        $alive = $false
        try {
            $proc = Get-Process -Id $p.Id -ErrorAction SilentlyContinue
            $alive = ($null -ne $proc) -and (-not $proc.HasExited)
        } catch { }
        if (-not $alive) {
            Write-Host "Процесс туннеля завершился — поднимаю заново..." -ForegroundColor Yellow
            break
        }

        if (Test-Tunnel $url) {
            $fails = 0
        } else {
            $fails++
            Write-Host ("Адрес не отвечает ({0}/{1})..." -f $fails, $failsToRestart) -ForegroundColor Yellow
            if ($fails -ge $failsToRestart) {
                Write-Host "Связь потеряна — перезапускаю туннель." -ForegroundColor Yellow
                try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { }
                break
            }
        }
    }

    # Прибираем старые логи, чтобы папка не засорялась
    try {
        Get-ChildItem -Path $proj -Filter ".tunnel-*.log" -Force -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 |
            Remove-Item -Force -ErrorAction SilentlyContinue
    } catch { }

    Start-Sleep -Seconds 3
}

