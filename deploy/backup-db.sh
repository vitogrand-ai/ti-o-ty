#!/usr/bin/env bash
#
# Автоматический бэкап Ти-О-Ту CRM на проде: дамп PostgreSQL + каталог загрузок.
#
# Зачем. Копии из `backups/` снимаются вручную на машине разработчика и к
# прод-базе отношения не имеют. Если упадёт диск VM — заказы, клиенты, оплаты
# и переписка не восстановятся ничем. Этот скрипт закрывает дыру.
#
# Что делает:
#   1. Снимает дамп БД в формате pg_dump -Fc (сжатый, восстанавливается
#      целиком и выборочно).
#   2. Проверяет целостность архива (pg_restore --list) — битый дамп не
#      сохраняем и не пускаем под ротацию как «готовую копию».
#   3. Архивирует uploads (вложения сделок и клиентов) — их в БД нет.
#   4. Опционально выгружает копии в Yandex Object Storage — офсайт.
#   5. Чистит локальные копии старше RETENTION_DAYS.
#
# Запуск вручную:  sudo /opt/tiocrm/deploy/backup-db.sh
# По расписанию:   systemd-таймер tiocrm-backup.timer (см. рядом).
#
# Конфигурация — через окружение. Значения по умолчанию рассчитаны на штатный
# деплой (nginx + systemd, PostgreSQL на той же VM).
set -euo pipefail

# ─────────────────────────── Конфигурация ───────────────────────────

# Файл окружения API: оттуда берём DATABASE_URL, чтобы реквизиты БД жили в
# одном месте и не разъезжались с настройками приложения.
ENV_FILE="${ENV_FILE:-/etc/tiocrm/api.env}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/tiocrm}"
UPLOADS_DIR="${UPLOADS_DIR:-/opt/tiocrm/apps/api/uploads}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

# Офсайт-выгрузка (опционально). Задайте в /etc/tiocrm/backup.env, например
#   BACKUP_S3_BUCKET=s3://tiocrm-backups/db
# и креды сервисного аккаунта Object Storage (AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY).
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-https://storage.yandexcloud.net}"

log() { printf '%s  %s\n' "$(date +%FT%T%z)" "$*"; }
die() { log "ОШИБКА: $*" >&2; exit 1; }

# ─────────────────────────── Реквизиты БД ───────────────────────────
# DATABASE_URL из окружения имеет приоритет; иначе достаём из env-файла API.
# Разбираем построчно (а не `source`), чтобы не выполнять чужой файл и не
# затянуть в скрипт JWT_SECRET и ключи каналов.
if [ -z "${DATABASE_URL:-}" ] && [ -r "$ENV_FILE" ]; then
  DATABASE_URL="$(sed -n 's/^[[:space:]]*DATABASE_URL[[:space:]]*=[[:space:]]*//p' "$ENV_FILE" \
    | tail -n 1 | sed 's/^"\(.*\)"$/\1/; s/^'"'"'\(.*\)'"'"'$/\1/')"
fi
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL не задан и не найден в ${ENV_FILE}"

command -v pg_dump >/dev/null 2>&1 || die "pg_dump не найден (apt install postgresql-client)"
command -v pg_restore >/dev/null 2>&1 || die "pg_restore не найден (apt install postgresql-client)"

TS="$(date +%Y-%m-%d-%H%M%S)"
DB_FILE="${BACKUP_DIR}/db-${TS}.dump"
UPLOADS_FILE="${BACKUP_DIR}/uploads-${TS}.tar.gz"

mkdir -p "$BACKUP_DIR"
# Дампы содержат все персональные данные клиентов — читать их может только root.
chmod 700 "$BACKUP_DIR"

# ─────────────────────────── Дамп БД ───────────────────────────
# Пишем во временный файл: пока дамп не снят и не проверен, он не считается
# валидной копией (частичный дамп не должен попасть под ротацию как «готовый»).
TMP="$(mktemp "${BACKUP_DIR}/.db-${TS}.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

log "Снимаю дамп базы…"
pg_dump -Fc --dbname="$DATABASE_URL" --file="$TMP" || die "pg_dump завершился с ошибкой"

[ -s "$TMP" ] || die "дамп пустой — возможно, БД недоступна"

# Проверка целостности: pg_restore --list читает оглавление архива.
# Обрезанный или повреждённый файл здесь и отсеивается.
pg_restore --list "$TMP" > /dev/null || die "архив не читается (pg_restore --list) — дамп повреждён"

mv "$TMP" "$DB_FILE"
chmod 600 "$DB_FILE"
trap - EXIT
log "БД сохранена: ${DB_FILE} ($(du -h "$DB_FILE" | cut -f1))"

# ─────────────────────────── Дамп загрузок ───────────────────────────
# Вложения (фото изделий «до/после», сканы квитанций) лежат на диске, а не в
# БД: без них дамп восстановит карточки со ссылками в никуда.
if [ -d "$UPLOADS_DIR" ]; then
  tar czf "$UPLOADS_FILE" -C "$(dirname "$UPLOADS_DIR")" "$(basename "$UPLOADS_DIR")" \
    || die "не удалось заархивировать uploads"
  chmod 600 "$UPLOADS_FILE"
  log "Загрузки сохранены: ${UPLOADS_FILE} ($(du -h "$UPLOADS_FILE" | cut -f1))"
else
  log "Каталог загрузок '${UPLOADS_DIR}' не найден — пропускаю."
fi

# ─────────────────────── Офсайт-выгрузка (S3) ───────────────────────
# Локальная копия лежит на том же диске, что и база: от потери VM она не
# спасает. Офсайт делает бэкап настоящим.
if [ -n "$BACKUP_S3_BUCKET" ]; then
  command -v aws >/dev/null 2>&1 \
    || die "BACKUP_S3_BUCKET задан, но aws CLI не установлен (apt install awscli)"
  log "Выгружаю в ${BACKUP_S3_BUCKET} (endpoint ${BACKUP_S3_ENDPOINT})…"
  aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$DB_FILE" "${BACKUP_S3_BUCKET}/" \
    || die "выгрузка дампа БД в S3 не удалась"
  if [ -f "$UPLOADS_FILE" ]; then
    aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp "$UPLOADS_FILE" "${BACKUP_S3_BUCKET}/" \
      || die "выгрузка uploads в S3 не удалась"
  fi
  log "Офсайт-копия выгружена."
else
  log "BACKUP_S3_BUCKET не задан — офсайт-выгрузка пропущена (только локально)."
fi

# ──────────────────── Ротация локальных копий ────────────────────
# На S3 срок хранения задавайте lifecycle-политикой бакета, а не здесь.
DELETED="$(find "$BACKUP_DIR" -maxdepth 1 -type f \
  \( -name 'db-*.dump' -o -name 'uploads-*.tar.gz' \) \
  -mtime "+${RETENTION_DAYS}" -print -delete | wc -l)"
log "Ротация: удалено локальных копий старше ${RETENTION_DAYS} дн.: ${DELETED}"

log "Готово."
