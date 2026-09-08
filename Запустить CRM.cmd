@echo off
chcp 65001 >nul
title Ти-О-Ту CRM
setlocal
set "PROJ=%~dp0"
set "PG=%USERPROFILE%\scoop\apps\postgresql\current\bin"
set "BUN=%USERPROFILE%\.bun\bin\bun.exe"

echo ============================================
echo   Ти-О-Ту CRM — запуск
echo ============================================

echo [1/5] База данных PostgreSQL (порт 5433)...
rem Лог держим вне папки данных: внутри неё Postgres конфликтует сам с собой
"%PG%\pg_ctl.exe" -D "%PROJ%.pgdata" -l "%PROJ%postgres.log" -o "-p 5433" -w -t 60 start

echo [2/5] Обновление структуры базы (миграции)...
pushd "%PROJ%apps\api"
"%BUN%" run db:deploy
popd

echo [3/5] Сервер API...
pushd "%PROJ%apps\api"
start "TIOCRM API" /min "%BUN%" run src/index.ts
popd

echo [4/5] Веб-интерфейс...
pushd "%PROJ%apps\web"
start "TIOCRM WEB" /min "%BUN%" run dev
popd

echo [5/5] Интернет-ссылка (Cloudflare-туннель)...
where cloudflared >nul 2>nul
if %errorlevel%==0 (
    start "TIOCRM ТУННЕЛЬ — не закрывать" powershell -NoProfile -ExecutionPolicy Bypass -File "%PROJ%tunnel-watchdog.ps1"
    echo   Сторож поднимет туннель и запишет адрес в файл «ССЫЛКА.txt»
) else (
    echo   cloudflared не установлен — интернет-ссылки не будет
)

echo.
echo Ждём запуска...
timeout /t 10 >nul
start "" http://localhost:5174
echo.
echo Готово!
echo   На этом компьютере:  http://localhost:5174
echo   Через интернет:      см. файл «ССЫЛКА.txt» в папке проекта
echo   Вход: admin@example.ru / TiO2-8b40a7c6
echo.
echo Это окно можно закрыть. Окно «TIOCRM ТУННЕЛЬ» — нельзя.
timeout /t 6 >nul
