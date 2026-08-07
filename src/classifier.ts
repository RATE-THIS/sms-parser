export type SmsCategory = 'decline' | 'code_bind' | 'code_sms' | 'income' | 'payment' | 'other' | 'monitor';

export interface ClassifiedSms {
  category: SmsCategory;
  cardLastFour: string | null;
  amount: number | null;
}

export function classifySms(content: string): ClassifiedSms {
  const result: ClassifiedSms = {
    category: 'other',
    cardLastFour: null,
    amount: null,
  };

  // Extract card last four digits
  const cardMatch = content.match(/[Кк]арт[аы]\s*\*(\d{4})/);
  if (cardMatch) {
    result.cardLastFour = cardMatch[1];
  }

  // Extract amount
  const amountMatch = content.match(/([\d\s]+(?:[,.]?\d{1,2})?)\s*(?:[₽р]|RUB)/);
  if (amountMatch) {
    result.amount = parseFloat(amountMatch[1].replace(/\s/g, '').replace(',', '.'));
  }

  // Classify by content patterns
  if (/[Оо]тказ\s/.test(content)) {
    result.category = 'decline';
  } else if (/код\s*\d+!\s*\w/i.test(content) || /код.*(?:WILDBERRIES|WB|OZON|сумма)/i.test(content)) {
    // Коды привязки/оплаты — "код 5756! WILDBERRIES. Сумма 11.00 RUB"
    result.category = 'code_bind';
  } else if (/[Нн]икому не говорите код|[Кк]од[:\s]+\d{4,6}/i.test(content)) {
    // Коды входа — "Никому не говорите код: 0094. Вход в Т-Бизнес"
    result.category = 'code_sms';
  } else if (/[Пп]ополнение|[Вв]озврат|[Зз]ачисление/.test(content)) {
    result.category = 'income';
  } else if (/[Оо]плата|[Сс]писание|[Пп]окупка|[Пп]еревод/.test(content)) {
    result.category = 'payment';
  }

  return result;
}

export const CATEGORY_LABELS: Record<SmsCategory, string> = {
  decline: '❌ Отказ',
  code_bind: '🔗 Код привязки',
  code_sms: '🔑 СМС код',
  income: '💰 Поступление',
  payment: '💸 Оплата',
  other: '📩 Иное',
  monitor: '🔔 Мониторинг',
};

export const CATEGORY_ENV_MAP: Record<SmsCategory, string> = {
  decline: 'TG_TOPIC_DECLINES',
  code_bind: 'TG_TOPIC_CODE_BIND',
  code_sms: 'TG_TOPIC_CODE_SMS',
  income: 'TG_TOPIC_INCOME',
  payment: 'TG_TOPIC_PAYMENTS',
  other: 'TG_TOPIC_OTHER',
  monitor: 'TG_TOPIC_MONITOR',
};
