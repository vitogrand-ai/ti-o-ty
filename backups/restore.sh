#!/usr/bin/env bash
# Восстановление базы TIOCRM из копии.
# Запуск: ./backups/restore.sh backups/tiocrm_ГГГГ-ММ-ДД_ЧЧММ.dump
# ВНИМАНИЕ: текущие данные будут заменены содержимым копии.
set -e
cd "$(dirname "$0")/.."

FILE="$1"
[ -z "$FILE" ] && { echo "Укажите файл копии: ./backups/restore.sh <файл.dump>"; exit 1; }
[ -f "$FILE" ] || { echo "Файл не найден: $FILE"; exit 1; }

PGBIN="/c/Users/VITOGRAND/scoop/apps/postgresql/current/bin"
read -r -p "Заменить текущие данные содержимым $FILE? (да/нет) " ANSWER
[ "$ANSWER" = "да" ] || { echo "Отменено"; exit 0; }

"$PGBIN/pg_restore.exe" -h localhost -p 5433 -U postgres -d tiocrm --clean --if-exists "$FILE"
echo "✓ база восстановлена из $FILE"
