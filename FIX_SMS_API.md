# Исправление SMS API — защита от повторной выдачи кода

## Проблема
После `release` код возвращается в пул и тот же аккаунт получает его повторно.
3 раза вводит один и тот же неверный код → карта перевыпускается.

## Решение
Добавить столбец `who_tried` — массив phone, которым код уже не подошёл.

---

## 1. Миграция БД

Добавить в начало `ensureTable()` в `db.ts` (или выполнить вручную):

```sql
ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS who_tried TEXT[] DEFAULT '{}';
```

---

## 2. Изменить `claimCode()` в `db.ts`

Добавить параметр `phone: string` и условие в SQL:

```typescript
async function claimCode(category: string, worker: string, phone?: string): Promise<...> {
```

SQL запрос — полный WHERE:

```sql
SELECT * FROM sms_messages
WHERE category IN ('code_bind', 'code_sms')
  AND used = FALSE
  AND created_at > NOW() - INTERVAL '5 minutes'
  AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL '30 seconds')
  AND (who_tried IS NULL OR NOT (who_tried @> ARRAY[$phone]))
ORDER BY created_at ASC
LIMIT 1
```

Если `phone` не передан — убрать условие `who_tried` (обратная совместимость).

---

## 3. Изменить `releaseCode()` в `db.ts`

Добавить параметр `phone` и записывать в `who_tried`:

```typescript
async function releaseCode(id: number, phone?: string): Promise<void> {
```

SQL:

```sql
UPDATE sms_messages
SET claimed_at = NULL,
    claimed_by = NULL,
    who_tried = array_append(COALESCE(who_tried, '{}'), $phone)
WHERE id = $id AND used = FALSE
```

Если `phone` не передан — не трогать `who_tried` (как было раньше).

---

## 4. `confirmCode()` — без изменений

`used = TRUE` закрывает код навсегда, всё ок.

---

## 5. Обновить эндпоинты в `api.ts`

### GET /api/code/claim
Принимать `?phone=79266086340`:
```typescript
const phone = req.query.phone as string | undefined;
// передать в claimCode(category, worker, phone)
```

### GET /api/code/wait
Принимать `?phone=79266086340`:
```typescript
const phone = req.query.phone as string | undefined;
// передать в claimCode(category, worker, phone) внутри цикла
```

### POST /api/code/release/:id
Принимать `phone` из body или query:
```typescript
const phone = req.body?.phone || req.query.phone as string | undefined;
// передать в releaseCode(id, phone)
```

---

## Жизненный цикл кода (после исправления)

```
1. SMS приходит → category=code_bind, used=FALSE, who_tried=[]

2. GET /api/code/wait?phone=79266086340
   → код свободен, phone нет в who_tried → выдаёт, ставит claimed_at

3a. Код подошёл → POST /api/code/confirm/569
   → used=TRUE (закрыт навсегда, никому не выдаётся)

3b. Код не подошёл → POST /api/code/release/569?phone=79266086340
   → claimed_at=NULL, who_tried=['79266086340']
   → этому аккаунту больше не выдастся
   → другим аккаунтам — можно попробовать

4. GET /api/code/wait?phone=79266086340 (повторно)
   → код 569 пропускается (phone в who_tried), ждёт новый код

5. Код старше 5 минут → протух, никому не выдаётся
```

---

## После применения

Сказать мне — обновлю вызовы в browser-service чтобы передавать `phone` в SMS API.
