# Бэкапы прода Ти-О-Ту CRM

Копии в `backups/` снимаются вручную на машине разработчика и к прод-базе
отношения не имеют. Прод (Yandex Cloud, nginx + systemd + PostgreSQL на той же
VM) бэкапится этими файлами.

## Что копируется

| Что                            | Чем                                 |
| ------------------------------ | ----------------------------------- |
| База (сделки, клиенты, оплаты, переписка) | `pg_dump -Fc` → `db-<дата>.dump` |
| Вложения (фото изделий, сканы) | `tar czf` → `uploads-<дата>.tar.gz` |

Вложения лежат на диске, а не в базе: без них дамп восстановит карточки со
ссылками в никуда, поэтому копируются вместе.

## Установка (один раз)

```bash
# 1. Клиент PostgreSQL — pg_dump/pg_restore/psql
sudo apt install postgresql-client

# 2. Скрипты уже лежат в /opt/tiocrm/deploy (выкатываются с кодом)
sudo chmod +x /opt/tiocrm/deploy/backup-db.sh /opt/tiocrm/deploy/restore-db.sh

# 3. systemd-юниты
sudo cp /opt/tiocrm/deploy/tiocrm-backup.service /etc/systemd/system/
sudo cp /opt/tiocrm/deploy/tiocrm-backup.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tiocrm-backup.timer

# 4. Проверить, что первый прогон проходит
sudo systemctl start tiocrm-backup
journalctl -u tiocrm-backup -n 30 --no-pager
ls -la /var/backups/tiocrm
```

Реквизиты БД скрипт берёт из `DATABASE_URL` в `/etc/tiocrm/api.env` — отдельно
настраивать ничего не нужно, и они не разъедутся с настройками API.

## Офсайт-копия (обязательно)

Локальная копия лежит на том же диске, что и база: от потери VM она не спасает.
Заведите бакет в Yandex Object Storage и сервисный аккаунт с правами на запись,
затем `/etc/tiocrm/backup.env` (права 600, root):

```ini
BACKUP_S3_BUCKET=s3://tiocrm-backups/db
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
```

Нужен `aws` CLI (`sudo apt install awscli`). Срок хранения на стороне бакета
задаётся lifecycle-политикой; локально копии старше 14 дней удаляются сами
(`BACKUP_RETENTION_DAYS`).

## Восстановление

Бэкап, который ни разу не восстанавливали, бэкапом не является. **Раз в месяц**
прогоняйте проверку — она ничего не ломает:

```bash
sudo /opt/tiocrm/deploy/restore-db.sh --test /var/backups/tiocrm/db-<дата>.dump
```

Дамп разворачивается во временную базу, выводятся счётчики `Deal` / `Client` /
`User` / `Payment`, затем временная база удаляется.

Боевое восстановление перезапишет текущую базу — сначала остановите API:

```bash
sudo systemctl stop tiocrm-api
sudo /opt/tiocrm/deploy/restore-db.sh --force /var/backups/tiocrm/db-<дата>.dump
sudo systemctl start tiocrm-api
```

Скрипт спросит имя базы для подтверждения и перед сносом сам снимет
страховочную копию текущего состояния (`pre-restore-<дата>.dump`) — если дамп
окажется не тем, откатиться будет куда.

Вложения возвращаются отдельно:

```bash
sudo systemctl stop tiocrm-api
sudo tar xzf /var/backups/tiocrm/uploads-<дата>.tar.gz -C /opt/tiocrm/apps/api
sudo chown -R tiocrm:tiocrm /opt/tiocrm/apps/api/uploads
sudo systemctl start tiocrm-api
```

## Секреты

`bash deploy/check-secrets.sh` — проверка, что боевые секреты не попали в
репозиторий (env-файлы в индексе, токены прямо в коде). Работает и без git.
