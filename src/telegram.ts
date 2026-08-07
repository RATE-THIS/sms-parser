import axios from 'axios';
import dotenv from 'dotenv';
import { SmsCategory, CATEGORY_LABELS, CATEGORY_ENV_MAP } from './classifier';

dotenv.config();

const BOT_TOKEN = process.env.TG_BOT_TOKEN || '';
const GROUP_ID = process.env.TG_GROUP_ID || '';
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function getTopicId(category: SmsCategory): number | null {
  const envKey = CATEGORY_ENV_MAP[category];
  const val = process.env[envKey];
  return val ? parseInt(val) : null;
}

export function isTelegramConfigured(): boolean {
  return Boolean(BOT_TOKEN && GROUP_ID);
}

export async function sendToTelegram(
  category: SmsCategory,
  phone: string,
  content: string,
  date: string,
  cardLastFour: string | null,
  amount: number | null,
  maxRetries: number = 3,
): Promise<boolean> {
  if (!isTelegramConfigured()) {
    console.log('[TG] Not configured, skipping');
    return false;
  }

  const topicId = getTopicId(category);
  const label = CATEGORY_LABELS[category];

  let text = `${label}\n\n`;
  text += `📱 <b>От:</b> ${phone}\n`;
  text += `📅 <b>Дата:</b> ${date}\n`;
  if (cardLastFour) text += `💳 <b>Карта:</b> *${cardLastFour}\n`;
  if (amount) text += `💵 <b>Сумма:</b> ${amount} ₽\n`;
  text += `\n📝 ${content}`;

  const params: any = {
    chat_id: GROUP_ID,
    text,
    parse_mode: 'HTML',
  };

  if (topicId) {
    params.message_thread_id = topicId;
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      await axios.post(`${TG_API}/sendMessage`, params);
      return true;
    } catch (err: any) {
      const retryAfter = err.response?.data?.parameters?.retry_after;
      if (retryAfter && attempt < maxRetries) {
        console.log(`[TG] Rate limited, waiting ${retryAfter}s...`);
        await sleep((retryAfter + 1) * 1000);
        continue;
      }
      console.error(`[TG] Send failed:`, err.response?.data || err.message);
      return false;
    }
  }

  return false;
}
