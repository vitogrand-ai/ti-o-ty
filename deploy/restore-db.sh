#!/usr/bin/env bash
#
# Восстановление базы Ти-О-Ту CRM из дампа pg_dump -Fc (см. backup-db.sh).
#
# Два режима:
#   Проверка (безопасно, ничего не ломает):
#       sudo /opt/tiocrm/deploy/restore-db.sh --test /var/backups/tiocrm/db-<...>.dump
#     Разворачивает дамп во ВРЕМЕННУЮ базу, показывает счётчики ключевых таблиц
#     и удаляет её. Бэкап, который ни разу не восстанавливали, бэкапом не
#     является — прогоняйте проверку раз в месяц.
#
#   Боевое восстановление (РАЗРУШИТЕЛЬНО — перезапишет текущую базу):
#       sudo systemctl stop tiocrm-api
#       sudo /opt/tiocrm/deploy/restore-db.sh --force /var/backups/tiocrm/db-<...>.dump
#       sudo systemctl start tiocrm-api
#
set -euo pipefail

ENV_FILE="${ENV_FILE:-/etc/tiocrm/api.env}"

log() { printf '%s  %s\n' "$(date +%FT%T%z)" "$*"; }
die() { log "ОШИБКА: $*" >&2; exit 1; }
usage() { echo "Использование: $0 [--test | --force] <файл-дампа.dump>"; exit 1; }

MODE=""
FILE=""
for arg in "$@"; do
  case "$arg" in
    --test) MODE="test" ;;
    --force) MODE="force" ;;
    -h|--help) usage ;;
    *) FILE="$arg" ;;
  esac
done
[ -n "$MODE" ] || usage
[ -n "$FILE" ] || usage
[ -f "$FILE" ] || die "файл дампа не найден: $FILE"

# Реквизиты БД — из того же env-файла, что и у backup-db.sh (одно место правды).
if [ -z "${DATABASE_URL:-}" ] && [ -r "$ENV_FILE" ]; then
  DATABASE_URL="$(sed -n 's/^[[:space:]]*DATABASE_URL[[:space:]]*=[[:space:]]*//p' "$ENV_FILE" \
    | tail -n 1 | sed 's/^"\(.*\)"$/\1/; s/^'"'"'\(.*\)'"'"'$/\1/')"
fi
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL не задан и не найден в ${ENV_FILE}"

command -v psql >/dev/null 2>&1 || die "psql не найден (apt install postgresql-client)"
command -v pg_restore >/dev/null 2>&1 || die "pg_restore не найден (apt install postgresql-client)"

# Имя базы из URL — оно же подсказывает, куда подключаться для служебных команд.
DB_NAME="$(printf '%s' "$DATABASE_URL" | sed -E 's#^[^/]*//[^/]*/([^?]*).*#\1#')"
[ -n "$DB_NAME" ] || die "не удалось разобрать имя базы из DATABASE_URL"
# URL той же инсталляции, но к служебной базе postgres: CREATE/DROP DATABASE
# нельзя выполнить, будучи подключённым к изменяемой базе.
ADMIN_URL="$(printf '%s' "$DATABASE_URL" | sed -E "s#(^[^/]*//[^/]*/)[^?]*#\1postgres#")"
VERIFY_DB="${VERIFY_DB:-${DB_NAME}_verify}"

if [ "$MODE" = "test" ]; then
  log "Тест-восстановление во временную базу '${VERIFY_DB}'…"
  psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null
  psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${VERIFY_DB}\";" >/dev/null

  VERIFY_URL="$(printf '%s' "$DATABASE_URL" | sed -E "s#(^[^/]*//[^/]*/)[^?]*#\1${VERIFY_DB}#")"
  # --no-owner: роли прода во временной базе не нужны.
  pg_restore --no-owner --dbname="$VERIFY_URL" "$FILE" \
    || { psql "$ADMIN_URL" -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null; die "pg_restore не смог развернуть дамп"; }

  log "Проверка данных:"
  psql "$VERIFY_URL" -c \
    'SELECT (SELECT count(*) FROM "Deal")   AS deals,
            (SELECT count(*) FROM "Client") AS clients,
            (SELECT count(*) FROM "User")   AS users,
            (SELECT count(*) FROM "Payment") AS payments;'

  psql "$ADMIN_URL" -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null
  log "Временная база удалена. Копия восстановима."
  exit 0
fi

# ─────────────────────── Боевое восстановление ───────────────────────
log "ВНИМАНИЕ: текущая база '${DB_NAME}' будет ПОЛНОСТЬЮ заменена дампом:"
log "  $FILE"
printf 'Введите имя базы для подтверждения (%s): ' "$DB_NAME"
read -r answer
[ "$answer" = "$DB_NAME" ] || die "подтверждение не совпало — ничего не сделано"

# Перед сносом снимаем страховочную копию текущего состояния: если дамп
# окажется не тем, откатиться будет куда.
SAFETY="/var/backups/tiocrm/pre-restore-$(date +%Y-%m-%d-%H%M%S).dump"
mkdir -p "$(dirname "$SAFETY")"
log "Страховочная копия текущей базы → ${SAFETY}"
pg_dump -Fc --dbname="$DATABASE_URL" --file="$SAFETY" || die "не удалось снять страховочную копию"

# Открытые соединения (например, не остановленный API) блокируют DROP DATABASE.
log "Отключаю прочие соединения с '${DB_NAME}'…"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null

log "Пересоздаю базу…"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";" >/dev/null
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${DB_NAME}\";" >/dev/null

log "Разворачиваю дамп…"
pg_restore --no-owner --dbname="$DATABASE_URL" "$FILE" \
  || die "pg_restore завершился с ошибкой. Откат: $0 --force ${SAFETY}"

log "Готово. Запустите API: sudo systemctl start tiocrm-api"
