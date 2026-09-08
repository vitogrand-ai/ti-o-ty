#!/usr/bin/env bash
# Резервная копия базы TIOCRM. Запуск: ./backups/backup.sh
# Хранит последние 30 копий, старые удаляет.
set -e
cd "$(dirname "$0")/.."

PGBIN="/c/Users/VITOGRAND/scoop/apps/postgresql/current/bin"
STAMP=$(date +%Y-%m-%d_%H%M)
OUT="backups/tiocrm_$STAMP.dump"

"$PGBIN/pg_dump.exe" -h localhost -p 5433 -U postgres -d tiocrm -Fc -f "$OUT"
echo "✓ $OUT ($(du -h "$OUT" | cut -f1))"

# Чистим старые копии, оставляя 30 последних
ls -1t backups/tiocrm_*.dump 2>/dev/null | tail -n +31 | while read -r old; do
  rm -f "$old"
  echo "  удалена старая копия: $old"
done
