import dotenv from 'dotenv';
dotenv.config();

import { pool, markTelegramSent } from './db';
import { sendToTelegram } from './telegram';
import { SmsCategory } from './classifier';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function resend() {
  const res = await pool.query(
    `SELECT id, phone, content, sms_date, category, card_last_four, amount
     FROM sms_messages WHERE telegram_sent = false ORDER BY id ASC`
  );

  console.log(`[Resend] ${res.rows.length} messages to send\n`);

  let sent = 0;
  let failed = 0;

  for (const row of res.rows) {
    const ok = await sendToTelegram(
      row.category as SmsCategory,
      row.phone,
      row.content,
      row.sms_date.toISOString().replace('T', ' ').slice(0, 19),
      row.card_last_four,
      row.amount ? parseFloat(row.amount) : null,
    );

    if (ok) {
      await markTelegramSent(row.id);
      sent++;
      // Small delay between successful sends
      await sleep(200);
    } else {
      failed++;
    }

    if ((sent + failed) % 10 === 0) {
      console.log(`[Resend] Progress: ${sent} sent, ${failed} failed, ${res.rows.length - sent - failed} remaining`);
    }
  }

  console.log(`\n[Resend] Done: ${sent} sent, ${failed} failed`);
  await pool.end();
}

resend().catch(console.error);
