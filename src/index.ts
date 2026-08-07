import dotenv from 'dotenv';
dotenv.config();

import { initDb, insertSms, markTelegramSent, smsExists } from './db';
import { fetchSms, deleteSms, getSmsCount, pingModem } from './modem';
import { classifySms, SmsCategory } from './classifier';
import { sendToTelegram, isTelegramConfigured } from './telegram';
import { startApi } from './api';

const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL || '15') * 1000;
const TG_DELAY = 150; // ms between Telegram sends to avoid rate limit
const MODEM_DOWN_ALERT_THRESHOLD = 60 * 60 * 1000; // 1 hour in ms
const MODEM_DOWN_ALERT_INTERVAL = 60 * 60 * 1000;  // re-alert every 1 hour

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// --- Modem connection state ---
let lastSuccessfulConnection: number = Date.now();
let modemOnline: boolean = true;
let lastAlertSentAt: number = 0;

async function sendMonitorAlert(text: string) {
  const category: SmsCategory = 'monitor';
  await sendToTelegram(category, 'SYSTEM', text, new Date().toISOString(), null, null);
}

async function handleModemStatus(reachable: boolean) {
  const now = Date.now();

  if (reachable) {
    if (!modemOnline) {
      // Recovery: modem was down, now back online
      const downtime = Math.round((now - lastSuccessfulConnection) / 1000 / 60);
      console.log(`[Monitor] Modem is BACK ONLINE (was down ~${downtime} min)`);
      await sendMonitorAlert(
        `Modem recovered. Was unreachable for ~${downtime} minutes.`
      );
      modemOnline = true;
      lastAlertSentAt = 0;
    }
    lastSuccessfulConnection = now;
  } else {
    if (modemOnline) {
      // First detection of modem going offline
      console.log('[Monitor] Modem is UNREACHABLE');
      modemOnline = false;
    }

    const downDuration = now - lastSuccessfulConnection;

    // Send alert if down > 1 hour and we haven't alerted in the last hour
    if (downDuration >= MODEM_DOWN_ALERT_THRESHOLD) {
      if (now - lastAlertSentAt >= MODEM_DOWN_ALERT_INTERVAL) {
        const downMinutes = Math.round(downDuration / 1000 / 60);
        console.log(`[Monitor] Sending modem-down alert (${downMinutes} min)`);
        await sendMonitorAlert(
          `Modem unreachable for ${downMinutes} minutes. Last successful connection: ${new Date(lastSuccessfulConnection).toISOString()}`
        );
        lastAlertSentAt = now;
      }
    }
  }
}

async function processSms() {
  try {
    // Check modem reachability first (pingModem uses a lightweight session request)
    const reachable = await pingModem();
    await handleModemStatus(reachable);

    if (!reachable) return;

    const count = await getSmsCount();
    if (count === 0) return;

    console.log(`[Poll] ${count} SMS in inbox`);

    const messages = await fetchSms(1, 20);

    for (const msg of messages) {
      // Skip if already processed (check index + content + date to handle index reuse)
      if (await smsExists(msg.index, msg.content, msg.date)) {
        continue;
      }

      // Classify
      const { category, cardLastFour, amount } = classifySms(msg.content);

      // Save to DB
      const record = await insertSms({
        modem_index: msg.index,
        phone: msg.phone,
        content: msg.content,
        sms_date: msg.date,
        category,
        card_last_four: cardLastFour,
        amount,
      });

      console.log(`[SMS] #${record.id} | ${category} | ${msg.phone} | ${msg.content.slice(0, 60)}...`);

      // Send to Telegram (with delay to avoid rate limit)
      const sent = await sendToTelegram(category, msg.phone, msg.content, msg.date, cardLastFour, amount);
      if (sent) {
        await markTelegramSent(record.id);
        await sleep(TG_DELAY);
      }

      // Delete from modem
      const deleted = await deleteSms(msg.index);
      if (deleted) {
        console.log(`[Modem] Deleted SMS #${msg.index}`);
      }
    }
  } catch (err: any) {
    console.error('[Error]', err.message);
  }
}

async function main() {
  console.log('=== SMS Parser started ===');
  console.log(`[Config] Poll interval: ${POLL_INTERVAL / 1000}s`);
  console.log(`[Config] Telegram: ${isTelegramConfigured() ? 'configured' : 'NOT configured'}`);
  console.log(`[Config] Monitor alert threshold: ${MODEM_DOWN_ALERT_THRESHOLD / 1000 / 60} min`);

  await initDb();

  // Start API server
  startApi();

  // First run immediately
  await processSms();

  // Then poll
  setInterval(processSms, POLL_INTERVAL);
}

main().catch(console.error);
