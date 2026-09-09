#!/usr/bin/env bash
# Применение миграций Prisma на проде.
#
# Зачем отдельный скрипт: подключение к базе лежит в /etc/tiocrm/api.env
# вместе с остальными секретами, и передавать этот файл в команду руками
# не нужно — его читает systemd. Запуск через systemd-run даёт процессу
# то же окружение, что и самому сервису, а секреты не попадают ни в
# историю команд, ни в логи деплоя.
#
# Запуск на сервере:  sudo bash /opt/tiocrm/deploy/migrate-prod.sh
#
# ВАЖНО: перед запуском сделайте дамп базы —
#   sudo -u postgres pg_dump tiocrm > /var/backups/tiocrm/pre-migrate.sql
set -euo pipefail

APP_DIR="/opt/tiocrm/apps/api"
ENV_FILE="/etc/tiocrm/api.env"
BUN="/home/tiocrm/.bun/bin/bun"

[ -f "$ENV_FILE" ] || { echo "Нет файла окружения $ENV_FILE"; exit 1; }
[ -x "$BUN" ] || { echo "Не найден bun: $BUN"; exit 1; }

echo "→ Состояние миграций"
systemd-run --wait --pipe --collect \
  -p User=tiocrm \
  -p EnvironmentFile="$ENV_FILE" \
  -p WorkingDirectory="$APP_DIR" \
  "$BUN" x prisma migrate status || true

echo
echo "→ Применение"
systemd-run --wait --pipe --collect \
  -p User=tiocrm \
  -p EnvironmentFile="$ENV_FILE" \
  -p WorkingDirectory="$APP_DIR" \
  "$BUN" x prisma migrate deploy

echo
echo "✓ Миграции применены"
