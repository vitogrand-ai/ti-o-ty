#!/usr/bin/env bash
# Гейт против попадания боевых секретов в репозиторий.
#
# Падает (exit 1), если:
#   1) в индекс git добавлен реальный .env-файл (кроме *.example);
#   2) в отслеживаемом файле известный секрет-ключ присвоен «живому» значению.
#
# Секреты и так закрыты .gitignore; это защита от случайного `git add -f` и от
# токена, вставленного прямо в код или конфиг. Вне git-репозитория проверяется
# рабочее дерево — скрипт полезен и до `git init`.
#
# Запуск: bash deploy/check-secrets.sh (и шаг в CI перед сборкой).
set -uo pipefail

if root="$(git rev-parse --show-toplevel 2>/dev/null)"; then
  cd "$root"
  IN_GIT=1
else
  cd "$(dirname "$0")/.."
  IN_GIT=0
  echo "ℹ Git-репозиторий не найден — проверяю рабочее дерево."
fi

fail=0

# Ключи, значение которых в отслеживаемом файле — всегда ошибка.
keys='JWT_SECRET|INBOX_WEBHOOK_SECRET|SITE_FORM_SECRET|TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET|VK_TOKEN|VK_SECRET|VK_CONFIRMATION|WAZZUP_API_KEY|WAZZUP_WEBHOOK_SECRET|WHATSAPP_TOKEN|WHATSAPP_APP_SECRET|AVITO_CLIENT_SECRET|YANDEX_API_KEY|YANDEX_OAUTH_TOKEN|IMAP_PASS|SMTP_PASS|AWS_SECRET_ACCESS_KEY'

# «Живое» значение: сразу после «=» стоит не пробел, не решётка, не кавычка,
# не плейсхолдер <...> и не подстановка $... — то есть похоже на настоящий ключ.
pattern="(${keys})=[^[:space:]#<\$\"']"

if [ "$IN_GIT" = "1" ]; then
  # 1) реальные env-файлы в индексе (кроме шаблонов *.example)
  tracked_env=$(git ls-files -- '*.env' '.env' '**/.env' 2>/dev/null | grep -vE '\.example$')
  if [ -n "$tracked_env" ]; then
    echo "❌ В индекс попали env-файлы с секретами:"
    echo "$tracked_env" | sed 's/^/   /'
    echo "   → git rm --cached <файл>; они должны остаться в .gitignore."
    fail=1
  fi

  # 2) секрет с живым значением в отслеживаемом файле
  hits=$(git grep -nIE "$pattern" -- ':!*.example' ':!*.md' ':!deploy/check-secrets.sh' 2>/dev/null)
else
  # Вне git: те же проверки по рабочему дереву, мимо служебных каталогов.
  loose_env=$(find . -name '*.env' -not -name '*.example' \
    -not -path './node_modules/*' -not -path './.git/*' 2>/dev/null)
  if [ -n "$loose_env" ]; then
    echo "ℹ Локальные env-файлы (в git попасть не должны):"
    echo "$loose_env" | sed 's/^/   /'
  fi
  hits=$(grep -rnIE "$pattern" . \
    --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist \
    --exclude-dir=backups --exclude='*.env' --exclude='*.example' \
    --exclude='*.md' --exclude='check-secrets.sh' 2>/dev/null)
fi

if [ -n "$hits" ]; then
  echo "❌ Похоже, секрет с реальным значением попал в отслеживаемый файл:"
  echo "$hits" | sed 's/^/   /'
  echo "   → уберите значение; секреты живут только в /etc/tiocrm/api.env."
  fail=1
fi

if [ "$fail" -eq 0 ]; then
  echo "✓ Секретов в отслеживаемых файлах не обнаружено."
fi
exit "$fail"
