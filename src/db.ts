import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

export const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5434'),
  database: process.env.DB_NAME || 'cards_tbank',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sms_messages (
      id SERIAL PRIMARY KEY,
      modem_index INTEGER NOT NULL,
      phone VARCHAR(50) NOT NULL,
      content TEXT NOT NULL,
      sms_date TIMESTAMP NOT NULL,
      category VARCHAR(20) NOT NULL DEFAULT 'other',
      card_last_four VARCHAR(4),
      amount NUMERIC(15,2),
      telegram_sent BOOLEAN DEFAULT FALSE,
      used BOOLEAN DEFAULT FALSE,
      claimed_at TIMESTAMP DEFAULT NULL,
      claimed_by VARCHAR(100) DEFAULT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
  // Migrate: add new columns if they don't exist
  const migrations = [
    `ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS used BOOLEAN DEFAULT FALSE`,
    `ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP DEFAULT NULL`,
    `ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(100) DEFAULT NULL`,
    `ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS who_tried TEXT[] DEFAULT '{}'`,
  ];
  for (const sql of migrations) {
    await pool.query(sql).catch(() => {});
  }
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sms_modem_index ON sms_messages(modem_index)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sms_category ON sms_messages(category)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sms_card_last_four ON sms_messages(card_last_four)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sms_date ON sms_messages(sms_date)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sms_codes ON sms_messages(category, used, claimed_at) WHERE category IN ('code_bind', 'code_sms')`);
  console.log('[DB] Table sms_messages ready');
}

export interface SmsRecord {
  id?: number;
  modem_index: number;
  phone: string;
  content: string;
  sms_date: string;
  category: string;
  card_last_four: string | null;
  amount: number | null;
  telegram_sent?: boolean;
}

export async function insertSms(sms: SmsRecord): Promise<SmsRecord & { id: number }> {
  const res = await pool.query(
    `INSERT INTO sms_messages (modem_index, phone, content, sms_date, category, card_last_four, amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [sms.modem_index, sms.phone, sms.content, sms.sms_date, sms.category, sms.card_last_four, sms.amount]
  );
  return res.rows[0];
}

export async function markTelegramSent(id: number) {
  await pool.query(`UPDATE sms_messages SET telegram_sent = TRUE WHERE id = $1`, [id]);
}

export async function smsExists(modemIndex: number, content: string, smsDate: string): Promise<boolean> {
  const res = await pool.query(
    `SELECT 1 FROM sms_messages WHERE modem_index = $1 AND content = $2 AND sms_date = $3 LIMIT 1`,
    [modemIndex, content, smsDate]
  );
  return res.rows.length > 0;
}

// --- Code management ---
// States: free → claimed → used (success) or free (released back)
// Expired: created_at older than CODE_TTL minutes (created_at = when saved to DB, always correct timezone)
// Auto-release: claimed_at older than CLAIM_TTL seconds (thread crashed)

const CODE_TTL_MIN = 5;      // код протухает через 5 минут
const CLAIM_TTL_SEC = 30;    // если поток не ответил за 30 сек — освобождаем

export function extractCode(content: string): string | null {
  const match = content.match(/код\s*[:\s]*(\d{4,6})/i);
  return match ? match[1] : null;
}

// Нормализация телефона: 89... → 79...
function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return '7' + digits.slice(1);
  }
  return digits;
}

/** Забрать код — блокирует на CLAIM_TTL_SEC. Возвращает null если нет свободных. */
export async function claimCode(category: string = 'code_bind', claimedBy?: string, phone?: string): Promise<any | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Автоосвобождение зависших claims (поток упал)
    await client.query(
      `UPDATE sms_messages
       SET claimed_at = NULL, claimed_by = NULL
       WHERE category = $1 AND used = false
         AND claimed_at IS NOT NULL
         AND claimed_at < NOW() - INTERVAL '${CLAIM_TTL_SEC} seconds'`,
      [category]
    );

    // Берём самый старый свободный непротухший код
    // Если передан phone — исключаем коды, которые этому phone уже не подошли
    const normalizedPhone = phone ? normalizePhone(phone) : null;
    const whereWhoTried = normalizedPhone
      ? `AND (who_tried IS NULL OR NOT (who_tried @> ARRAY[$2]))`
      : '';
    const params = normalizedPhone ? [category, normalizedPhone] : [category];

    const res = await client.query(
      `SELECT id, phone, content, sms_date, category, card_last_four, amount
       FROM sms_messages
       WHERE category = $1
         AND used = false
         AND claimed_at IS NULL
         AND created_at > NOW() - INTERVAL '${CODE_TTL_MIN} minutes'
         ${whereWhoTried}
       ORDER BY sms_date ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      params
    );

    const row = res.rows[0];
    if (row) {
      await client.query(
        `UPDATE sms_messages SET claimed_at = NOW(), claimed_by = $2 WHERE id = $1`,
        [row.id, claimedBy || null]
      );
      await client.query('COMMIT');
      return row;
    }

    await client.query('COMMIT');
    return null;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Код подошёл — помечаем как использованный навсегда */
export async function confirmCode(id: number) {
  await pool.query(
    `UPDATE sms_messages SET used = TRUE WHERE id = $1`,
    [id]
  );
}

/** Код не подошёл — возвращаем в пул, записываем phone в who_tried */
export async function releaseCode(id: number, phone: string) {
  const normalized = normalizePhone(phone);
  await pool.query(
    `UPDATE sms_messages
     SET claimed_at = NULL,
         claimed_by = NULL,
         who_tried = array_append(COALESCE(who_tried, '{}'), $2)
     WHERE id = $1 AND used = false`,
    [id, normalized]
  );
}

/** Список свободных непротухших кодов (без claim) */
export async function listAvailableCodes(category: string = 'code_bind'): Promise<any[]> {
  // Сначала автоосвобождаем зависшие
  await pool.query(
    `UPDATE sms_messages
     SET claimed_at = NULL, claimed_by = NULL
     WHERE category = $1 AND used = false
       AND claimed_at IS NOT NULL
       AND claimed_at < NOW() - INTERVAL '${CLAIM_TTL_SEC} seconds'`,
    [category]
  );

  const res = await pool.query(
    `SELECT id, phone, content, sms_date, category, card_last_four, amount, claimed_at, claimed_by
     FROM sms_messages
     WHERE category = $1
       AND used = false
       AND created_at > NOW() - INTERVAL '${CODE_TTL_MIN} minutes'
     ORDER BY sms_date DESC`,
    [category]
  );
  return res.rows;
}
