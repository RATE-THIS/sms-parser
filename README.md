# SMS Parser

SMS parser for Huawei GSM modem → PostgreSQL → Telegram topics.

Fetches SMS from Huawei modem via HTTP API (through proxy), classifies them by category, saves to PostgreSQL, forwards to corresponding Telegram group topics, and deletes from modem. Provides API for consuming SMS codes in multi-threaded environments.

## Architecture

```
Huawei Modem (192.168.1.1)
    ↓ HTTP API via proxy
SMS Parser (this service)
    ↓               ↓               ↓
PostgreSQL      Telegram Bot    REST API (:3002)
(sms_messages)  (group topics)  (code management)
```

## SMS Categories

| Category | Topic | Pattern |
|----------|-------|---------|
| `decline` | ❌ Отказ | "Отказ WB*Wildberries. Карта *XXXX..." |
| `code_bind` | 🔗 Код привязки | "код 5756! WILDBERRIES. Сумма 11.00 RUB" |
| `code_sms` | 🔑 СМС код | "Никому не говорите код: 0094. Вход..." |
| `income` | 💰 Поступление | "Пополнение", "Возврат СБП", "Зачисление" |
| `payment` | 💸 Оплата | "Оплата", "Списание", "Перевод" |
| `other` | 📩 Иное | Everything else |
| `monitor` | 🔔 Мониторинг | System alerts (modem down/recovery) |

## Database

Table `sms_messages` in existing `cards_tbank` database:

| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL PK | Auto-increment ID |
| modem_index | INTEGER | SMS index in modem |
| phone | VARCHAR(50) | Sender (e.g. "T-Bank") |
| content | TEXT | SMS text |
| sms_date | TIMESTAMP | When SMS was received (modem time) |
| category | VARCHAR(20) | Classification category |
| card_last_four | VARCHAR(4) | Extracted card number (nullable) |
| amount | NUMERIC(15,2) | Extracted amount (nullable) |
| telegram_sent | BOOLEAN | Whether forwarded to Telegram |
| used | BOOLEAN | Code consumed successfully |
| claimed_at | TIMESTAMP | When a thread claimed this code |
| claimed_by | VARCHAR(100) | Thread identifier (for debugging) |
| who_tried | TEXT[] | Phones that already tried this code (prevents re-issue) |
| created_at | TIMESTAMP | Record creation time (DB time, used for TTL) |

## Code Management API

Base URL: `http://147.45.150.245:3002`

### Flow for multi-threaded card binding

```
1. Thread triggers SMS code on marketplace

2. Wait for code (long polling, up to 60s):
   GET /api/code/wait?category=code_bind&timeout=60&worker=thread-1&phone=79266086340
   → { ok: true, id: 42, code: "5756", ... }
   → { ok: false, message: "Timeout: no code received" }

3. Try the code

4a. Code worked:
    POST /api/code/confirm/42

4b. Code didn't work (wrong one):
    POST /api/code/release/42  (body: { "phone": "79266086340" })
    → code returns to pool but will NOT be issued to this phone again
    → other phones can still receive this code
```

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/code/claim?category=code_bind&worker=id&phone=7...` | Claim oldest available code (blocks for 30s) |
| GET | `/api/code/wait?category=code_bind&timeout=60&worker=id&phone=7...` | Long poll — wait for code up to timeout |
| POST | `/api/code/confirm/:id` | Mark code as used (final) |
| POST | `/api/code/release/:id` | Release code back to pool (**phone required** in body or query) |
| GET | `/api/code/list?category=code_bind` | List available codes (read-only) |
| GET | `/api/stats` | SMS statistics by category |

### Code lifecycle

- **TTL: 5 minutes** from `created_at` — expired codes are never returned
- **Claim lock: 30 seconds** — if thread doesn't confirm/release, code auto-releases
- **Concurrency safe**: uses `FOR UPDATE SKIP LOCKED` — parallel threads get different codes
- **Duplicate protection**: `who_tried` array tracks phones that already tried a code — prevents re-issuing the same wrong code to the same account
- `?worker=` parameter is optional, used for debugging (shows in `/api/code/list`)
- `?phone=` parameter is optional on claim/wait (filters out already-tried codes), **required** on release (returns 400 without it)
- Phone numbers are normalized: `89...` → `79...`

## Setup

```bash
cp .env.example .env
# Edit .env with your values
npm install
```

## Configuration (.env)

```env
# Database (shared with tbank-cards)
DB_HOST=147.45.150.245
DB_PORT=5434
DB_NAME=cards_tbank
DB_USER=postgres
DB_PASSWORD=postgres

# Huawei Modem
MODEM_URL=http://192.168.1.1
PROXY_URL=http://user:pass@proxy:port

# Telegram
TG_BOT_TOKEN=your_bot_token
TG_GROUP_ID=-100xxxxxxxxxx
TG_TOPIC_DECLINES=2
TG_TOPIC_CODE_BIND=6
TG_TOPIC_CODE_SMS=22
TG_TOPIC_INCOME=3
TG_TOPIC_PAYMENTS=4
TG_TOPIC_OTHER=7
TG_TOPIC_MONITOR=327

# API
API_PORT=3002

# Poll interval in seconds
POLL_INTERVAL=15
```

## Run

```bash
# Development
npm start

# Test modem connection
npm test

# Resend failed Telegram messages
npx ts-node src/resend.ts
```

## Docker

```bash
docker compose up -d --build
```

Requires `tbank-cards_tbank` Docker network (from tbank-cards project).

## Modem Monitoring

- Pings modem every poll cycle (15s)
- If modem unreachable > 1 hour → alert to monitoring topic (repeats hourly)
- When modem recovers → recovery notification with downtime duration
- All modem errors are caught gracefully — service never crashes

## Duplicate Detection

SMS deduplication uses `modem_index + content + sms_date` triple check. This handles Huawei modem index reuse after SMS deletion.

## Project Structure

```
src/
  index.ts        — Main loop: poll → classify → save → send → delete + monitoring
  modem.ts        — Huawei modem HTTP API client (via proxy)
  classifier.ts   — SMS classification by content patterns
  telegram.ts     — Telegram Bot API with rate limit retry
  db.ts           — PostgreSQL connection, queries, code management
  api.ts          — Express REST API for code consumption
  resend.ts       — Resend failed Telegram messages
  test-modem.ts   — Test modem connectivity
```

## Huawei Modem API

No browser emulation needed. Uses XML API endpoints:

- `GET /api/webserver/SesTokInfo` — session + CSRF token
- `POST /api/sms/sms-list` — fetch SMS (paginated, 20 per page)
- `POST /api/sms/delete-sms` — delete SMS by index
- `GET /api/sms/sms-count` — inbox count
