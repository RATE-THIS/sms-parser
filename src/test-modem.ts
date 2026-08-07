import dotenv from 'dotenv';
dotenv.config();

import { fetchSms, getSmsCount } from './modem';
import { classifySms, CATEGORY_LABELS } from './classifier';

async function test() {
  console.log('=== Testing modem connection ===\n');

  const count = await getSmsCount();
  console.log(`SMS in inbox: ${count}\n`);

  const messages = await fetchSms(1, 10);
  console.log(`Fetched: ${messages.length} messages\n`);

  for (const msg of messages) {
    const { category, cardLastFour, amount } = classifySms(msg.content);
    console.log(`[${CATEGORY_LABELS[category]}] ${msg.phone} | ${msg.date}`);
    if (cardLastFour) console.log(`  Card: *${cardLastFour}`);
    if (amount) console.log(`  Amount: ${amount} ₽`);
    console.log(`  ${msg.content.slice(0, 80)}`);
    console.log();
  }
}

test().catch(console.error);
