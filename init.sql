-- SMS messages table (add to existing cards_tbank database)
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
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sms_modem_index ON sms_messages(modem_index);
CREATE INDEX IF NOT EXISTS idx_sms_category ON sms_messages(category);
CREATE INDEX IF NOT EXISTS idx_sms_card_last_four ON sms_messages(card_last_four);
CREATE INDEX IF NOT EXISTS idx_sms_date ON sms_messages(sms_date);
