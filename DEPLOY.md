# SMS Parser — развёртывание

Сервис перехвата SMS-кодов с Huawei-модема. Используется для привязки карт и авторизации.

## Стек
- Node.js 20 (Alpine)
- TypeScript (ts-node)
- PostgreSQL (порт 5434, общая БД с T-Bank Cards API)

## Порт
- **3002**

## Переменные окружения (.env)
```
DB_HOST=               # Хост PostgreSQL
DB_PORT=5434           # Порт PostgreSQL
DB_NAME=               # Имя базы
DB_USER=               # Пользователь БД
DB_PASSWORD=           # Пароль БД

MODEM_URL=             # URL Huawei-модема (для чтения SMS)
PROXY_URL=             # HTTP-прокси (опционально)

TG_BOT_TOKEN=          # Telegram-бот токен
TG_GROUP_ID=           # ID группы Telegram

# Топики Telegram (для маршрутизации по типам SMS)
TG_TOPIC_DECLINES=
TG_TOPIC_CODES=
TG_TOPIC_INCOME=
TG_TOPIC_CARD_BIND=
TG_TOPIC_PAYMENTS=
TG_TOPIC_OTHER=

POLL_INTERVAL=         # Интервал опроса модема (секунды)
```

## Запуск
```bash
cp .env.example .env   # заполнить переменные
docker compose up -d
```

## Зависимости
- PostgreSQL (порт 5434) — должен быть доступен
- Huawei-модем — физическое устройство в сети
- Telegram Bot API
- На текущем сервере: http://88.99.67.57:3002

## Инициализация БД
```bash
psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d $DB_NAME -f init.sql
```
